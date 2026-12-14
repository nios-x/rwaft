# Your task: ship the next most valuable improvement to Rwaft

Rwaft is a Vercel-style deployment platform with AI app generation. The maintainer's vision, a ledger of past autopilot work, open autopilot PRs and the maintainer's open issues are in the context section at the end of this prompt.

## 1. Get oriented (keep it quick)

- Read the README, and CLAUDE.md / AGENTS.md / CONTRIBUTING.md if present. Skim the project layout.
- Run `git log --oneline -40` to see what changed recently.
- Work out how the project is built and tested.

## 2. Pick one idea

List 5 to 8 candidates, drawing on:

- The maintainer's open issues. These come first whenever one fits in a single PR.
- Gaps you can see in the code: critical paths without tests, unhandled errors, security weaknesses (auth, input validation, secrets handling, build isolation, rate limiting), slow paths, rough developer experience, missing or stale docs.
- What comparable platforms offer (Vercel, Netlify, Render, Railway, Fly.io, Coolify, Dokploy). You may search the web for their feature lists and changelogs.

Score each candidate on user value, fit with the vision, risk, and whether it fits in one reviewable PR. Drop anything already in the ledger or covered by an open PR, including near-duplicates. Pick the best one.

When the basics have gaps, prefer making existing features solid over adding new surface area: a platform people can trust beats one with many half-working features.

## 3. Build it

- Implement it in the style of the surrounding code.
- Add or update tests that would fail without your change.
- Update docs and config examples if behavior or configuration changed.
- Run the harness checks listed at the end (plus anything narrower and faster while iterating). Fix until they pass.
- Commit, using conventional commits (feat:, fix:, perf:, test:, refactor:, docs:, chore:).

## 4. Report

Return the structured output:

- `status`: `done` if the work is committed and the checks pass. `skipped` if, after honest effort, you couldn't produce a change worth reviewing; explain why in `reason`. The harness then discards the branch and logs the idea so it isn't retried.
- `title`: the PR title, conventional-commit style, under 72 characters.
- `idea`: one line for the ledger.
- `body`: the PR description in Markdown, with these sections: **What** (the change), **Why** (the user value, plus one or two lines on which candidates you passed over and why), **How** (key design decisions and trade-offs), **Testing** (what you ran and what the new tests cover), **Follow-ups** (natural next steps, if any).
- `closes_issue`: the issue number, only if this PR fully resolves one of the listed issues.
