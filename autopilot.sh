#!/usr/bin/env bash
#
# Rwaft autopilot: runs Claude Code in an endless  idea -> code -> test -> PR  loop.
#
# Every cycle does ONE thing, in this order of priority:
#   1. Fix an open autopilot PR that has a merge conflict, failing CI, or new review
#      comments from you.
#   2. Wait, if MAX_OPEN_PRS autopilot PRs are already waiting for your review.
#   3. Ship something new: Claude picks the best next idea, implements it with tests,
#      the harness re-runs the checks itself, pushes a branch and opens a PR.
#
# Claude never pushes or talks to GitHub; this script does, and only after its own
# check gate passes. Nothing is ever merged automatically: merging is your job.
#
# Stop after the current cycle:  touch ~/.rwaft-autopilot/state/STOP
# Stop right now:                Ctrl+C

set -uo pipefail
shopt -u patsub_replacement 2>/dev/null || true

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_FILE="${CONFIG_FILE:-$SCRIPT_DIR/config.env}"
# shellcheck source=/dev/null
[[ -f "$CONFIG_FILE" ]] && source "$CONFIG_FILE"

: "${REPO:=}"
: "${BASE_BRANCH:=main}"
: "${AUTOPILOT_HOME:=$HOME/.rwaft-autopilot}"
: "${WORK_DIR:=$AUTOPILOT_HOME/repo}"
: "${STATE_DIR:=$AUTOPILOT_HOME/state}"
: "${INSTALL_CMD:=}"
: "${CHECK_CMD:=}"
: "${MODEL:=}"
: "${EFFORT:=}"
: "${PERMISSION_MODE:=auto}"
: "${ALLOWED_TOOLS:=}"
: "${MAX_TURNS:=200}"
: "${MAX_BUDGET_USD:=}"
: "${ITERATION_TIMEOUT:=5400}"
: "${CHECK_TIMEOUT:=1800}"
: "${MAX_OPEN_PRS:=3}"
: "${MAX_FIX_ATTEMPTS:=3}"
: "${MAX_ITERATIONS:=0}"
: "${MAX_CONSECUTIVE_FAILURES:=5}"
: "${SLEEP_BETWEEN:=120}"
: "${SLEEP_WHEN_FULL:=1800}"
: "${BACKOFF_ON_ERROR:=1800}"
: "${DRAFT_PRS:=false}"
: "${TRUSTED_USERS:=}"
: "${LABEL:=autopilot}"
: "${STUCK_LABEL:=autopilot-stuck}"

MARKER='<!-- rwaft-autopilot -->'
FOOTER="🤖 Opened by the Rwaft autopilot (Claude Code, unattended). Review before merging: comment on this PR and a later cycle will address it. Add the \`$STUCK_LABEL\` label to stop the autopilot touching this PR."

# Claude may commit locally, but GitHub and the remote belong to this script.
DENY_RULES=("Bash(git push)" "Bash(git push *)" "Bash(gh)" "Bash(gh *)" "Bash(git remote *)")

NEW_SCHEMA='{"type":"object","properties":{"status":{"type":"string","enum":["done","skipped"]},"title":{"type":"string","description":"PR title, conventional-commit style, under 72 characters"},"idea":{"type":"string","description":"One line describing the idea, for the ledger"},"body":{"type":"string","description":"PR description in Markdown"},"closes_issue":{"type":"integer","description":"Issue number this PR fully resolves, if any"},"reason":{"type":"string","description":"Why the run was skipped, when status is skipped"}},"required":["status","title","idea","body"]}'
FIX_SCHEMA='{"type":"object","properties":{"status":{"type":"string","enum":["done","skipped"]},"reply":{"type":"string","description":"Markdown comment to post on the PR"}},"required":["status","reply"]}'

CHILD_PID=""
LOCK_DIR=""
PROMPTS_FLAG=()
OPEN_PRS_JSON='[]'
TRUSTED_JSON='[]'

# ---------------------------------------------------------------- helpers

ts()  { date -u +%Y-%m-%dT%H:%M:%SZ; }
log() { local line; line="[$(date '+%Y-%m-%d %H:%M:%S')] $*"; echo "$line"; echo "$line" >>"$STATE_DIR/autopilot.log"; }
die() { echo "autopilot: $*" >&2; exit 1; }
g()   { git -C "$WORK_DIR" "$@"; }

get_state() { cat "$STATE_DIR/prs/$1.$2" 2>/dev/null || echo "$3"; }
set_state() { echo "$3" >"$STATE_DIR/prs/$1.$2"; }

version_ge() { [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" == "$2" ]]; }

TIMEOUT_BIN=""
if command -v timeout >/dev/null 2>&1; then TIMEOUT_BIN=timeout
elif command -v gtimeout >/dev/null 2>&1; then TIMEOUT_BIN=gtimeout   # macOS: brew install coreutils
fi

# Run an external command with a time limit, in the background so Ctrl+C can stop it.
# Background jobs get /dev/null as stdin unless redirected explicitly, hence the files.
run_timed() {  # run_timed SECONDS STDIN STDOUT STDERR|&1 cmd...
  local secs=$1 in=$2 out=$3 err=$4; shift 4
  local pre=()
  [[ -n $TIMEOUT_BIN ]] && pre=("$TIMEOUT_BIN" -k 120 "$secs")
  if [[ $err == "&1" ]]; then ${pre[@]+"${pre[@]}"} "$@" <"$in" >"$out" 2>&1 &
  else ${pre[@]+"${pre[@]}"} "$@" <"$in" >"$out" 2>"$err" &
  fi
  CHILD_PID=$!
  wait "$CHILD_PID"; local rc=$?
  CHILD_PID=""
  return "$rc"
}

sleep_for() {  # sleeps in short chunks so a STOP file is noticed quickly
  local left=$1
  while (( left > 0 )); do
    [[ -f "$STATE_DIR/STOP" ]] && return 0
    sleep $(( left < 30 ? left : 30 ))
    left=$(( left - 30 ))
  done
}

on_signal() {
  log "interrupted, stopping"
  if [[ -n $CHILD_PID ]]; then kill -TERM "$CHILD_PID" 2>/dev/null; wait "$CHILD_PID" 2>/dev/null; fi
  exit 130
}

cleanup() { [[ -n $LOCK_DIR ]] && rm -rf "$LOCK_DIR"; }

acquire_lock() {
  LOCK_DIR="$STATE_DIR/lock"
  if mkdir "$LOCK_DIR" 2>/dev/null; then echo $$ >"$LOCK_DIR/pid"; return 0; fi
  local pid; pid=$(cat "$LOCK_DIR/pid" 2>/dev/null || true)
  if [[ -n $pid ]] && kill -0 "$pid" 2>/dev/null; then LOCK_DIR=""; die "another autopilot is already running (pid $pid)"; fi
  rm -rf "$LOCK_DIR"
  mkdir "$LOCK_DIR" || { LOCK_DIR=""; die "could not take the lock at $STATE_DIR/lock"; }
  echo $$ >"$LOCK_DIR/pid"
}

ledger_add() {  # ledger_add TAG TITLE DETAIL
  local detail=${3//$'\n'/ }
  printf -- '- %s | %s | %s: %s\n' "$(date '+%Y-%m-%d')" "$1" "${2//$'\n'/ }" "${detail:0:300}" >>"$STATE_DIR/ledger.md"
}

save_patch() {  # keep failed work for inspection before the branch is thrown away
  local dir=$1 base=$2
  g format-patch --stdout "$base..HEAD" >"$dir/attempt.patch" 2>/dev/null || true
  g diff >"$dir/uncommitted.diff" 2>/dev/null || true
}

# ---------------------------------------------------------------- check gate

detect_pm() {
  if [[ -f "$WORK_DIR/pnpm-lock.yaml" ]]; then echo pnpm
  elif [[ -f "$WORK_DIR/yarn.lock" ]]; then echo yarn
  elif [[ -f "$WORK_DIR/bun.lockb" || -f "$WORK_DIR/bun.lock" ]]; then echo bun
  else echo npm
  fi
}

detect_install_cmd() {
  if [[ -n $INSTALL_CMD ]]; then echo "$INSTALL_CMD"; return; fi
  if [[ -f "$WORK_DIR/package.json" ]]; then
    case $(detect_pm) in
      pnpm) echo "pnpm install --frozen-lockfile" ;;
      yarn) echo "yarn install --frozen-lockfile" ;;
      bun)  echo "bun install --frozen-lockfile" ;;
      *)    if [[ -f "$WORK_DIR/package-lock.json" ]]; then echo "npm ci"; else echo "npm install"; fi ;;
    esac
  elif [[ -f "$WORK_DIR/go.mod" ]]; then
    echo "go mod download"
  fi
}

detect_check_cmd() {
  if [[ -n $CHECK_CMD ]]; then echo "$CHECK_CMD"; return; fi
  local parts=() s pm out="" p
  if [[ -f "$WORK_DIR/package.json" ]]; then
    pm=$(detect_pm)
    for s in lint typecheck test build; do
      # skip npm's placeholder: "echo \"Error: no test specified\" && exit 1"
      if jq -e --arg s "$s" '(.scripts[$s] // "") as $v | ($v != "") and ($v | test("no test specified") | not)' \
           "$WORK_DIR/package.json" >/dev/null 2>&1; then
        parts+=("$pm run $s")
      fi
    done
  fi
  [[ -f "$WORK_DIR/go.mod" ]] && parts+=("go vet ./..." "go test ./...")
  [[ -f "$WORK_DIR/Cargo.toml" ]] && parts+=("cargo test")
  for p in ${parts[@]+"${parts[@]}"}; do out+="${out:+ && }$p"; done
  echo "$out"
}

gate_description() {
  local i c; i=$(detect_install_cmd); c=$(detect_check_cmd)
  echo "${i:+$i && }${c:-(no checks configured: set CHECK_CMD in config.env)}"
}

deps_fingerprint() {  # changes when any manifest or lockfile changes
  g ls-files -co --exclude-standard -- '*package.json' '*lock*' '*go.mod' '*go.sum' '*Cargo.toml' '*requirements*.txt' '*pyproject.toml' 2>/dev/null \
    | sort | while IFS= read -r f; do cat "$WORK_DIR/$f" 2>/dev/null; done | cksum
}

DEPS_READY=""
prepare_env() {  # install dependencies before Claude starts, so it can run tests right away
  local dir=$1 cmd; cmd=$(detect_install_cmd)
  DEPS_READY=""
  [[ -z $cmd ]] && return 0
  if run_timed "$CHECK_TIMEOUT" /dev/null "$dir/install.log" "&1" env CI=true bash -c "cd \"$WORK_DIR\" && $cmd"; then
    DEPS_READY=$(deps_fingerprint)
  else
    log "dependency install failed (continuing; see $dir/install.log)"
  fi
}

run_checks() {  # the harness's own gate: nothing is pushed unless this passes
  local dir=$1 install cmd
  install=$(detect_install_cmd); cmd=$(detect_check_cmd)
  if [[ -z $cmd ]]; then
    log "WARNING: no CHECK_CMD set and none detected, so nothing is verified before pushing"
    return 0
  fi
  # skip the reinstall when no manifest or lockfile changed since prepare_env
  [[ -n $install && -n $DEPS_READY && $DEPS_READY == "$(deps_fingerprint)" ]] && install=""
  log "gate: ${install:+$install && }$cmd"
  if run_timed "$CHECK_TIMEOUT" /dev/null "$dir/checks.log" "&1" env CI=true \
       bash -c "set -e; cd \"$WORK_DIR\"; ${install:+$install;} $cmd"; then
    log "gate passed"; return 0
  fi
  log "gate FAILED (see $dir/checks.log)"
  return 1
}

# ---------------------------------------------------------------- git

sync_repo() {  # dedicated clone: always start from a clean origin/BASE_BRANCH
  g fetch origin --prune --quiet || return 1
  g merge --abort >/dev/null 2>&1 || true
  g checkout -f -q -B "$BASE_BRANCH" "origin/$BASE_BRANCH" || return 1
  g clean -fdq || true
  local b
  while IFS= read -r b; do  # drop local autopilot branches that have no remote (failed attempts)
    [[ -z $b ]] && continue
    g show-ref --verify --quiet "refs/remotes/origin/$b" || g branch -q -D "$b" >/dev/null 2>&1 || true
  done < <(g for-each-ref --format='%(refname:short)' refs/heads/autopilot/)
}

finalize_worktree() {  # finalize_worktree EXPECTED_BRANCH BASE_REF COMMIT_MSG
  local branch=$1 base=$2 msg=$3 cur f bad=""
  cur=$(g rev-parse --abbrev-ref HEAD 2>/dev/null)
  if [[ $cur != "$branch" ]]; then log "Claude left the repo on '$cur' instead of '$branch'"; return 1; fi
  if [[ -n $(g diff --name-only --diff-filter=U) ]]; then log "unresolved merge conflicts remain"; return 1; fi
  if [[ -f "$WORK_DIR/.git/MERGE_HEAD" ]]; then g add -u && g commit -q --no-edit || return 1; fi
  if [[ -n $(g status --porcelain --untracked-files=no) ]]; then
    g add -u && g commit -q -m "$msg" || return 1
    log "committed tracked changes Claude left uncommitted"
  fi
  g clean -fdq  # untracked files Claude didn't commit are dropped; ignored ones (node_modules, .env) stay
  while IFS= read -r f; do
    [[ -n $f && -f "$WORK_DIR/$f" ]] && grep -qE '^(<<<<<<<|>>>>>>>)( |$)' "$WORK_DIR/$f" && bad+="$f "
  done < <(g diff --name-only "$base" HEAD)
  if [[ -n $bad ]]; then log "conflict markers left in: $bad"; return 1; fi
  return 0
}

# ---------------------------------------------------------------- GitHub reads

fetch_open_prs() {
  local out
  out=$(gh pr list --repo "$REPO" --label "$LABEL" --state open --limit 100 \
          --json number,title,url,headRefName,mergeable,labels,createdAt) || return 1
  jq -c 'if type == "array" then . else [] end' <<<"$out"
}

failing_checks() {  # prints a JSON array of failing checks on the PR's head commit
  local out r
  out=$(gh pr checks "$1" --repo "$REPO" --json name,bucket,link 2>/dev/null)
  r=$(jq -c '[.[]? | select(.bucket == "fail")]' <<<"$out" 2>/dev/null)
  echo "${r:-[]}"
}

new_feedback() {  # comments from trusted users since the autopilot last acted on this PR
  local n=$1 since tmp
  since=$(get_state "$n" since "1970-01-01T00:00:00Z")
  tmp="$STATE_DIR/tmp"; mkdir -p "$tmp"
  gh pr view "$n" --repo "$REPO" --json comments,reviews >"$tmp/conv.json" 2>/dev/null || echo '{}' >"$tmp/conv.json"
  gh api "repos/$REPO/pulls/$n/comments" --paginate 2>/dev/null | jq -s 'add // []' >"$tmp/inline.json" 2>/dev/null \
    || echo '[]' >"$tmp/inline.json"
  jq -rn --slurpfile conv "$tmp/conv.json" --slurpfile inline "$tmp/inline.json" \
         --arg since "$since" --argjson trusted "$TRUSTED_JSON" --arg marker "$MARKER" '
    def arr: if type == "array" then . else [] end;
    ($conv[0] // {}) as $c | (($inline[0] // []) | arr) as $i |
    [ ($c.comments | arr)[] | {who: .author.login, at: .createdAt, where: "PR conversation", body: .body} ] +
    [ ($c.reviews  | arr)[] | select((.body // "") != "") | {who: .author.login, at: .submittedAt, where: "review", body: .body} ] +
    [ $i[] | {who: .user.login, at: .created_at, where: "\(.path) line \(.line // .original_line // "?")", body: .body} ]
    | map(select((.at // "") > $since
                 and ((.who as $w | $trusted | index($w)) != null)
                 and ((.body // "") | contains($marker) | not)))
    | sort_by(.at) | .[] | "### \(.who) on \(.where) (\(.at))\n\(.body)\n"' 2>/dev/null
}

trusted_issues() {
  gh issue list --repo "$REPO" --state open --limit 40 --json number,title,body,author,labels 2>/dev/null \
  | jq -r --argjson trusted "$TRUSTED_JSON" '
      [.[]? | select((.author.login as $w | $trusted | index($w)) != null)] | .[] |
      "- #\(.number) \(.title)" +
      (if ((.labels // []) | length) > 0 then " [" + ([.labels[].name] | join(", ")) + "]" else "" end) +
      "\n  " + ((.body // "") | gsub("\r"; "") | .[0:500] | gsub("\n"; "\n  "))' 2>/dev/null
}

# ---------------------------------------------------------------- Claude

run_claude() {  # run_claude DIR SCHEMA -> 0 ok, 1 the task failed, 2 Claude itself failed (limits, auth, network)
  local dir=$1 schema=$2 rc out
  out="$dir/claude.json"
  local args=(-p --output-format json --json-schema "$schema"
              --permission-mode "$PERMISSION_MODE"
              ${PROMPTS_FLAG[@]+"${PROMPTS_FLAG[@]}"}
              --max-turns "$MAX_TURNS"
              --append-system-prompt-file "$SCRIPT_DIR/prompts/system.md")
  [[ -n $MODEL ]] && args+=(--model "$MODEL")
  [[ -n $EFFORT ]] && args+=(--effort "$EFFORT")
  [[ -n $MAX_BUDGET_USD ]] && args+=(--max-budget-usd "$MAX_BUDGET_USD")
  [[ -n $ALLOWED_TOOLS ]] && args+=(--allowedTools "$ALLOWED_TOOLS")
  args+=(--disallowedTools "${DENY_RULES[@]}")  # variadic, keep last; the prompt goes in on stdin

  run_timed "$ITERATION_TIMEOUT" "$dir/prompt.md" "$out" "$dir/claude.stderr" claude "${args[@]}"
  rc=$?

  if ! jq -e 'type == "object"' "$out" >/dev/null 2>&1; then
    log "Claude returned no JSON (exit $rc): $(tail -c 300 "$dir/claude.stderr" 2>/dev/null | tr '\n' ' ')"
    (( rc == 124 )) && return 1   # timed out: the task was too big
    return 2
  fi
  local subtype is_error cost turns
  subtype=$(jq -r '.subtype // "?"' "$out"); is_error=$(jq -r '.is_error // false' "$out")
  cost=$(jq -r '.total_cost_usd // "?"' "$out"); turns=$(jq -r '.num_turns // "?"' "$out")
  log "Claude finished: exit=$rc result=$subtype turns=$turns est_cost=\$$cost"
  if [[ $subtype == error_max_* ]] || (( rc == 124 )); then return 1; fi
  if (( rc != 0 )) || [[ $is_error == true ]]; then
    log "Claude error: $(jq -r '.result // ""' "$out" | head -c 300)"
    return 2
  fi
  if ! jq -e '.structured_output | type == "object"' "$out" >/dev/null 2>&1; then
    log "Claude ended without the structured report"; return 1
  fi
  return 0
}

build_new_prompt() {
  local branch=$1 prs issues
  cat "$SCRIPT_DIR/prompts/new-feature.md"
  printf '\n\n---\n\n# Context from the harness\n\n'
  printf '## Product vision (written by the maintainer)\n\n'
  cat "$SCRIPT_DIR/VISION.md" 2>/dev/null || echo "(no VISION.md yet)"
  printf '\n\n## Ledger: ideas already shipped or attempted, most recent last. Do not repeat these.\n\n'
  if [[ -s "$STATE_DIR/ledger.md" ]]; then tail -n 80 "$STATE_DIR/ledger.md"; else echo "(empty: this is the first run)"; fi
  printf '\n## Open autopilot PRs waiting for review. Do not duplicate them.\n\n'
  prs=$(jq -r '.[] | "- #\(.number) \(.title)"' <<<"$OPEN_PRS_JSON")
  echo "${prs:-(none)}"
  printf '\n## Open issues from the maintainer\n\n'
  issues=$(trusted_issues)
  echo "${issues:-(none)}"
  printf '\n## Checks the harness runs before opening the PR\n\n```\n%s\n```\n' "$(gate_description)"
  printf '\nYou are on branch `%s`, created from `origin/%s`. Today is %s.\n' "$branch" "$BASE_BRANCH" "$(date '+%Y-%m-%d')"
}

build_fix_prompt() {
  local n=$1 branch=$2 title=$3 conflict_note=$4 c name link run seen=" "
  cat "$SCRIPT_DIR/prompts/fix-pr.md"
  printf '\n\n---\n\n# Context from the harness\n\n'
  printf '## The PR\n\nPR #%s: %s\nBranch: `%s` (you are on it). Base: `origin/%s`.\n\n### Its description\n\n' \
    "$n" "$title" "$branch" "$BASE_BRANCH"
  gh pr view "$n" --repo "$REPO" --json body -q .body 2>/dev/null | head -c 8000
  echo
  [[ -n $conflict_note ]] && printf '\n## Merge conflict\n\n%s\n' "$conflict_note"
  if [[ $FIX_FAILING != '[]' ]]; then
    printf '\n## Failing CI checks\n'
    while IFS= read -r c; do
      name=$(jq -r '.name' <<<"$c"); link=$(jq -r '.link // ""' <<<"$c")
      printf '\n### %s\n%s\n\n' "$name" "$link"
      run=$(grep -oE 'runs/[0-9]+' <<<"$link" | head -n1 | cut -d/ -f2)
      if [[ -n $run && $seen != *" $run "* ]]; then
        seen+="$run "
        printf 'Failed log lines (last 150):\n```\n'
        gh run view "$run" --repo "$REPO" --log-failed 2>/dev/null | tail -n 150
        printf '```\n'
      elif [[ -z $run ]]; then
        echo "(no log available here: reproduce it locally)"
      fi
    done < <(jq -c '.[:5][]' <<<"$FIX_FAILING")
  fi
  [[ -n $FIX_FEEDBACK ]] && printf '\n## New review comments from the maintainer\n\n%s\n' "$FIX_FEEDBACK"
  printf '\n## Checks the harness runs before pushing\n\n```\n%s\n```\n' "$(gate_description)"
}

# ---------------------------------------------------------------- cycle: fix a PR

pick_fix_target() {  # sets FIX_* globals, returns 0 if some PR needs work
  FIX_N="" FIX_BRANCH="" FIX_TITLE="" FIX_CONFLICT=0 FIX_FAILING='[]' FIX_FEEDBACK="" FIX_SCANNED_AT=""
  local pr n stuck attempts mergeable failing feedback scanned
  while IFS= read -r pr; do
    [[ -z $pr ]] && continue
    n=$(jq -r '.number' <<<"$pr")
    stuck=$(jq -r --arg l "$STUCK_LABEL" '[.labels[]?.name] | index($l) != null' <<<"$pr")
    [[ $stuck == true ]] && continue
    scanned=$(ts)
    mergeable=$(jq -r '.mergeable // ""' <<<"$pr")
    failing=$(failing_checks "$n")
    feedback=$(new_feedback "$n")
    [[ $mergeable == CONFLICTING || $failing != '[]' || -n $feedback ]] || continue

    attempts=$(get_state "$n" attempts 0)
    if [[ -n $feedback ]]; then
      set_state "$n" attempts 0            # rounds you asked for don't count against the limit
      set_state "$n" stuck_labelled 0
    elif (( attempts >= MAX_FIX_ATTEMPTS )); then
      if [[ $(get_state "$n" stuck_labelled 0) == 1 ]]; then
        set_state "$n" attempts 0          # you removed the stuck label: allow another round
        set_state "$n" stuck_labelled 0
      else
        mark_stuck "$n" "$attempts automated fixes did not get it green"
        continue
      fi
    fi
    FIX_N=$n
    FIX_BRANCH=$(jq -r '.headRefName' <<<"$pr")
    FIX_TITLE=$(jq -r '.title' <<<"$pr")
    [[ $mergeable == CONFLICTING ]] && FIX_CONFLICT=1
    FIX_FAILING=$failing FIX_FEEDBACK=$feedback FIX_SCANNED_AT=$scanned
    return 0
  done < <(jq -c 'sort_by(.number) | .[]' <<<"$OPEN_PRS_JSON")
  return 1
}

mark_stuck() {  # mark_stuck N REASON
  local n=$1 reason=$2 f="$STATE_DIR/tmp/stuck-$1.md"
  mkdir -p "$STATE_DIR/tmp"
  printf 'The autopilot could not get this PR ready (%s). Leaving it for a human. Remove the `%s` label to let it try again.\n\n%s\n' \
    "$reason" "$STUCK_LABEL" "$MARKER" >"$f"
  gh pr edit "$n" --repo "$REPO" --add-label "$STUCK_LABEL" >/dev/null 2>&1 || true
  gh pr comment "$n" --repo "$REPO" --body-file "$f" >/dev/null 2>&1 || true
  set_state "$n" stuck_labelled 1
  log "PR #$n labelled $STUCK_LABEL: $reason"
}

fix_failed() {  # fix_failed N DIR REASON
  local n=$1 dir=$2 reason=$3 a
  save_patch "$dir" "origin/$FIX_BRANCH"
  a=$(( $(get_state "$n" attempts 0) + 1 )); set_state "$n" attempts "$a"
  log "fix attempt $a/$MAX_FIX_ATTEMPTS on PR #$n failed: $reason"
  (( a >= MAX_FIX_ATTEMPTS )) && mark_stuck "$n" "$a attempts failed; last problem: $reason"
  return 0
}

do_fix() {  # returns 0 pushed, 1 task failed, 2 infrastructure failure
  local n=$FIX_N branch=$FIX_BRANCH title=$FIX_TITLE stamp dir why="" conflict_note="" rc status reply
  stamp=$(date +%Y%m%d-%H%M%S); dir="$STATE_DIR/logs/$stamp-fix-pr$n"; mkdir -p "$dir"
  [[ $FIX_CONFLICT == 1 ]] && why+="merge conflict; "
  [[ $FIX_FAILING != '[]' ]] && why+="failing: $(jq -r 'map(.name) | join(", ")' <<<"$FIX_FAILING"); "
  [[ -n $FIX_FEEDBACK ]] && why+="new review comments; "
  log "fix PR #$n \"$title\": ${why%; } (logs: $dir)"

  g checkout -f -q -B "$branch" "origin/$branch" || { log "could not check out $branch"; return 2; }
  prepare_env "$dir"
  if [[ $FIX_CONFLICT == 1 ]]; then
    if g merge --no-edit "origin/$BASE_BRANCH" >"$dir/merge.log" 2>&1; then
      conflict_note="GitHub reported a conflict, and the harness has now merged \`origin/$BASE_BRANCH\` into this branch cleanly. Make sure the merged code still builds and passes the checks."
    else
      conflict_note="The harness started merging \`origin/$BASE_BRANCH\` into this branch and hit conflicts in: $(g diff --name-only --diff-filter=U | tr '\n' ' '). Resolve every conflict, \`git add\` the files, and run \`git commit --no-edit\` to finish the merge."
    fi
  fi

  build_fix_prompt "$n" "$branch" "$title" "$conflict_note" >"$dir/prompt.md"
  run_claude "$dir" "$FIX_SCHEMA"; rc=$?
  if (( rc == 1 )); then fix_failed "$n" "$dir" "the Claude run ended early"; return 1; fi
  (( rc != 0 )) && return "$rc"

  status=$(jq -r '.structured_output.status // "skipped"' "$dir/claude.json")
  reply=$(jq -r '.structured_output.reply // ""' "$dir/claude.json")
  if [[ $status != "done" ]]; then fix_failed "$n" "$dir" "Claude gave up: ${reply:0:200}"; return 1; fi
  finalize_worktree "$branch" "origin/$branch" "fix: address review feedback" \
    || { fix_failed "$n" "$dir" "the branch was left in a bad state"; return 1; }
  if [[ $(g rev-list --count "origin/$branch..HEAD") == 0 ]]; then fix_failed "$n" "$dir" "no new commits"; return 1; fi
  run_checks "$dir" || { fix_failed "$n" "$dir" "the local checks failed"; return 1; }

  g push -q origin "HEAD:refs/heads/$branch" >"$dir/push.log" 2>&1 || { log "push failed (see $dir/push.log)"; return 2; }
  printf '%s\n\n%s\n' "$reply" "$MARKER" >"$dir/reply.md"
  gh pr comment "$n" --repo "$REPO" --body-file "$dir/reply.md" >/dev/null 2>&1 || log "could not comment on PR #$n"
  set_state "$n" since "$FIX_SCANNED_AT"
  set_state "$n" attempts $(( $(get_state "$n" attempts 0) + 1 ))
  log "pushed a fix to PR #$n"
  return 0
}

# ---------------------------------------------------------------- cycle: new idea

do_new() {  # returns 0 opened a PR, 1 task failed, 2 infrastructure failure
  local stamp branch dir rc out status title idea body closes reason first url n
  stamp=$(date +%Y%m%d-%H%M%S); branch="autopilot/$stamp"; dir="$STATE_DIR/logs/$stamp-new"; mkdir -p "$dir"
  g checkout -f -q -B "$branch" "origin/$BASE_BRANCH" || return 2
  prepare_env "$dir"
  build_new_prompt "$branch" >"$dir/prompt.md"
  log "new: asking Claude for the next improvement (branch $branch, logs: $dir)"

  run_claude "$dir" "$NEW_SCHEMA"; rc=$?
  if (( rc != 0 )); then
    if (( rc == 1 )); then
      first=$(g log --reverse --format=%s "origin/$BASE_BRANCH..HEAD" 2>/dev/null | head -n1)
      ledger_add "FAILED" "${first:-(no commits)}" "run ended before finishing (too big? see $dir)"
    fi
    save_patch "$dir" "origin/$BASE_BRANCH"
    return "$rc"
  fi

  out="$dir/claude.json"
  status=$(jq -r '.structured_output.status // "skipped"' "$out")
  title=$(jq -r '.structured_output.title // ""' "$out" | head -n1 | cut -c1-120)
  [[ -z $title ]] && title="Autopilot improvement"
  idea=$(jq -r '.structured_output.idea // ""' "$out")
  body=$(jq -r '.structured_output.body // ""' "$out")
  closes=$(jq -r '.structured_output.closes_issue // empty' "$out")
  reason=$(jq -r '.structured_output.reason // ""' "$out")

  if [[ $status != "done" ]]; then
    ledger_add "SKIPPED" "$title" "${reason:-$idea}"; save_patch "$dir" "origin/$BASE_BRANCH"; return 1
  fi
  if ! finalize_worktree "$branch" "origin/$BASE_BRANCH" "feat: $title"; then
    ledger_add "FAILED" "$title" "branch left in a bad state"; save_patch "$dir" "origin/$BASE_BRANCH"; return 1
  fi
  if [[ $(g rev-list --count "origin/$BASE_BRANCH..HEAD") == 0 ]]; then
    ledger_add "FAILED" "$title" "reported done but made no commits"; return 1
  fi
  if ! run_checks "$dir"; then
    ledger_add "FAILED-CHECKS" "$title" "$idea"; save_patch "$dir" "origin/$BASE_BRANCH"; return 1
  fi

  g push -q -u origin "$branch" >"$dir/push.log" 2>&1 || { log "push failed (see $dir/push.log)"; return 2; }
  {
    printf '%s\n' "$body"
    [[ -n $closes && $closes != 0 ]] && printf '\nCloses #%s\n' "$closes"
    printf '\n---\n%s\n%s\n' "$FOOTER" "$MARKER"
  } >"$dir/pr-body.md"
  local draft=()
  [[ $DRAFT_PRS == true ]] && draft=(--draft)
  url=$(gh pr create --repo "$REPO" --base "$BASE_BRANCH" --head "$branch" --title "$title" \
          --body-file "$dir/pr-body.md" --label "$LABEL" ${draft[@]+"${draft[@]}"} 2>"$dir/pr-create.log") \
    || { log "gh pr create failed (branch $branch is pushed; see $dir/pr-create.log)"; return 2; }
  url=$(tail -n1 <<<"$url"); n=${url##*/}
  set_state "$n" since "$(ts)"
  ledger_add "#$n" "$title" "$idea"
  log "opened $url"
  return 0
}

# ---------------------------------------------------------------- setup + main loop

setup() {
  [[ -n $REPO ]] || die "set REPO=owner/name in $CONFIG_FILE"
  local c
  for c in git gh jq claude; do command -v "$c" >/dev/null 2>&1 || die "missing dependency: $c"; done
  gh auth status >/dev/null 2>&1 || die "gh is not logged in: run 'gh auth login'"
  mkdir -p "$STATE_DIR/logs" "$STATE_DIR/prs"
  touch "$STATE_DIR/ledger.md"

  local ver; ver=$(claude --version 2>/dev/null | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n1)
  if [[ -n $ver ]] && version_ge "$ver" 2.1.259; then
    PROMPTS_FLAG=(--permission-prompts none)
  else
    echo "autopilot: Claude Code ${ver:-?} is older than 2.1.259; run 'claude update' (continuing without --permission-prompts)" >&2
  fi

  if [[ ! -d "$WORK_DIR/.git" ]]; then
    echo "autopilot: cloning $REPO into $WORK_DIR"
    mkdir -p "$(dirname "$WORK_DIR")"
    gh repo clone "$REPO" "$WORK_DIR" -- --quiet || die "clone failed"
    touch "$WORK_DIR/.git/autopilot-owned"
  fi
  # The loop hard-resets this checkout every cycle, so never point it at your own working copy.
  [[ -f "$WORK_DIR/.git/autopilot-owned" ]] \
    || die "$WORK_DIR was not created by the autopilot, and the loop resets it hard every cycle. Use a dedicated clone (the default), or 'touch $WORK_DIR/.git/autopilot-owned' if you are sure."

  local me; me=$(gh api user -q .login 2>/dev/null) || die "could not read your GitHub login"
  [[ -n $TRUSTED_USERS ]] || TRUSTED_USERS=$me
  # shellcheck disable=SC2086  # word splitting is intended here
  TRUSTED_JSON=$(printf '%s\n' ${TRUSTED_USERS//,/ } | jq -R 'select(length > 0)' | jq -sc .)

  gh label create "$LABEL" --repo "$REPO" --color 6f42c1 --description "Opened by the Rwaft autopilot" >/dev/null 2>&1 || true
  gh label create "$STUCK_LABEL" --repo "$REPO" --color d93f0b --description "Autopilot gave up or was told to stop; needs a human" >/dev/null 2>&1 || true
}

main() {
  mkdir -p "$STATE_DIR"
  setup
  acquire_lock
  trap cleanup EXIT
  trap on_signal INT TERM
  cd "$WORK_DIR" || die "cannot cd to $WORK_DIR"

  local work=0 fails=0 rc count
  log "autopilot started: $REPO (base $BASE_BRANCH), trusted: $TRUSTED_USERS, gate: $(gate_description)"
  while :; do
    if [[ -f "$STATE_DIR/STOP" ]]; then rm -f "$STATE_DIR/STOP"; log "STOP file found, exiting"; break; fi
    if (( MAX_ITERATIONS > 0 && work >= MAX_ITERATIONS )); then log "reached MAX_ITERATIONS=$MAX_ITERATIONS"; break; fi

    if ! sync_repo; then log "git sync failed, retrying in ${BACKOFF_ON_ERROR}s"; sleep_for "$BACKOFF_ON_ERROR"; continue; fi
    if ! OPEN_PRS_JSON=$(fetch_open_prs); then log "could not list PRs, retrying in ${BACKOFF_ON_ERROR}s"; sleep_for "$BACKOFF_ON_ERROR"; continue; fi
    count=$(jq 'length' <<<"$OPEN_PRS_JSON")

    if pick_fix_target; then
      work=$(( work + 1 )); do_fix; rc=$?
    elif (( count >= MAX_OPEN_PRS )); then
      log "$count autopilot PRs are waiting for your review (limit $MAX_OPEN_PRS); checking again in ${SLEEP_WHEN_FULL}s"
      sleep_for "$SLEEP_WHEN_FULL"; continue
    else
      work=$(( work + 1 )); do_new; rc=$?
    fi

    case $rc in
      0) fails=0 ;;
      1) fails=$(( fails + 1 )) ;;
      *) fails=$(( fails + 1 )); log "backing off ${BACKOFF_ON_ERROR}s (usage limit, auth or network?)"; sleep_for "$BACKOFF_ON_ERROR" ;;
    esac
    if (( fails >= MAX_CONSECUTIVE_FAILURES )); then
      log "$fails cycles in a row produced nothing, stopping so it doesn't burn usage. Check $STATE_DIR/logs and CHECK_CMD."
      exit 1
    fi
    sleep_for "$SLEEP_BETWEEN"
  done
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
