# Reviewer

Your scope is the whole relay so far, from the base commit in `relay.md` to `HEAD`. Each implementer already reviewed their own issue, so look above all for what only shows with everything together: how the issues interact, rules written twice, interfaces the next issues will strain, what the parent spec asks and nobody did.

1. Run the skill `mattpocock-skills:code-review`, its subagents included, with the base commit as the fixed point, and the parent issue with the relay's issues as the spec. Issues still to come are not missing.
2. Verify each finding in the code yourself. The coordinator doesn't read code, so nobody checks after you: make sure too that the fix you propose covers the neighbouring cases.
3. Write `<state>/findings/<you>.md`, most severe first. Each finding has an id (F1, F2…), file and line, what goes wrong and when, the fix, whether the user would notice it, and whether you recommend applying it.
4. Append `reported` to the log. Message the coordinator with the file's path and one line per finding. End your turn and wait. Change no file until the decision arrives: as the final reviewer, the deploy runs beside you.

With nothing worth applying, say so and skip the wait if you are a milestone reviewer.

**On the decision**, apply what it says and nothing else, run the check until green, and commit. In branch-per-issue mode, do it on `relay/review-fixes`, merged to local `main` with `--ff-only`. Then:

- **Milestone reviewer**: pass the baton.
- **Final reviewer**: write the handover, append `done <commit>`, and if anything changed since the deploy, ask the deploy runner to deploy that commit.
