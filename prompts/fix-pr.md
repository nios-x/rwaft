# Your task: get an existing autopilot PR ready to merge

You are on the branch of an open Rwaft PR that an earlier autopilot run opened. Something needs attention: a merge conflict, failing CI checks, review comments from the maintainer, or several of these. The details are in the context section at the end of this prompt.

1. Understand the PR first: run `git log --oneline origin/<base>..HEAD` and `git diff origin/<base>...HEAD`, and read its description below.
2. Merge conflict: if a merge is in progress, resolve every conflicted file so that both the base branch's changes and this PR's intent survive. Then `git add` the files and run `git commit --no-edit`.
3. Failing checks: find the root cause from the logs, and reproduce it locally if you can. Fix the code, not the check.
4. Review comments: address every one. If a comment asks for something you think is wrong, do the closest reasonable thing and explain your reasoning in the reply rather than ignoring it.
5. Run the harness checks listed at the end until they pass, and commit.

Return the structured output:

- `status`: `done` when the fixes are committed and the checks pass. `skipped` if you couldn't fix it; explain why in `reply`.
- `reply`: a Markdown comment to post on the PR, with one bullet per problem or review comment saying what you changed (or why you didn't).
