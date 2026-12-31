# Workers amend while an MR is unreviewed

The captain's commit rule replaces two served lines that told workers to add commits.
The crewmate core's "Never combine your commits" sentence now says: while no person has approved or commented on the branch's open MR since its last push, fold each change in with `git commit --amend` and push with `--force-with-lease`; after a person has, add a new commit and push without force; run `mr-review-state.sh` first where it exists; when unsure, treat the branch as reviewed.
The review-fix handoff's "Commit and report the fix" now names the same amend or new-commit choice.
It costs about 90 tokens in the crewmate prompt.
