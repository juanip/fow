# Close a relay

By typing `/relay cerrar`, the user says they tried the app and it is fine. It authorizes, for this relay only: merging to `main`, pushing, closing its issues, deploying `main`, deleting its branches and archiving its sessions.

1. **Ready?** Every runner is `done`, every finding has a decision, and nothing is uncommitted in tracked files. Otherwise, say what is missing and stop. If an issue asks for something only the user can check and they haven't mentioned it, close it anyway and say so at the end.
2. **Private data.** Look over the files the relay added or changed since the base commit, without reading the code whole: no exports, dumps or coordinates that could be real. The repo is public. On any doubt, stop and ask.
3. **Merge.** `git fetch`. In shared mode, `git switch main && git merge --ff-only relay/<id>`. If `origin/main` moved meanwhile, stop: tell the user what came in and how you would join it, since it needs a new check.
4. **Push** `main`.
5. **Issues.** Close each with a comment: its commits, and what its handover says the pull request should have told. Then close a parent if none of its sub-issues is open.
6. **Deploy**, if the last deployed commit in the log isn't `main`'s: ask the deploy runner, and wait for it.
7. **Clean up.** Delete the relay's branches with `git branch -d`. Remove the test stack with `docker compose -p fow-check down`, without `-v`. Keep the backups, the `before-` image and the state folder.
8. **Archive** the sessions listed in `relay.md`, and only those, once none is working.
9. Append `coordinator closed` to the log.

Report in Spanish, in a few lines: what was published and closed, whether the GitHub check passed or is still running (`gh run list --commit <sha>`), what stays open, and bugs the handovers mention that have no issue, offering to file them.
