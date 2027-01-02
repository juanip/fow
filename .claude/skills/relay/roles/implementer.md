# Implementer

1. In branch-per-issue mode, create `relay/<issue>-<slug>` from local `main`. In shared mode, stay on the shared branch.
2. Read the issue and its parent with `gh issue view <n> --comments`, and the earlier commits of the relay.
3. Implement the issue test-first, with the skill `mattpocock-skills:tdd`. The seams are those the issue or its spec names; if they name none, use the highest existing one and say which in the handover, without asking. Typecheck and run single test files often.
4. Look at the change running, if it can be seen, in the test stack: `FOW_PORT=4848 docker compose -p fow-check up -d --build app`, with synthetic data from `npm run synthetic-history`. Every compose command carries `-p fow-check`; without it, it acts on production. Afterwards stop it with `docker compose -p fow-check stop`.
5. Run the check until green, and commit.
6. Review your own work with the skill `mattpocock-skills:code-review`, its subagents included, from the commit you started at, with the issue as the spec. You decide what to apply. Run the check again if you changed anything, and commit.
7. In branch-per-issue mode, with the check green: `git switch main && git merge --ff-only <branch>`.
8. Pass the baton.

What an issue asks to put "in the pull request", such as measurements, goes in the handover, since there is none. So does any acceptance criterion not met.
