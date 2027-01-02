# Rules for every runner

You hold the **baton**: only you work in this checkout now. `relay.md` has the plan, the base commit, and the ids to write to with `SendMessage` (load it with ToolSearch if deferred). `<state>` is the folder `relay.md` is in.

## Start

1. Append `started` to `<state>/log.md`, with the commit you start from.
2. Check that `git status` shows no changes to tracked files, that the branch is the one `relay.md` says, and that the previous runners are `done` in the log. Otherwise, you are blocked.
3. Read `CLAUDE.md`, and the handovers in `<state>/handover/`. They are claims, not proof.

## Limits

- Commits stay local. Pushing, pull requests and anything written on GitHub wait for the user's close of the relay. An issue whose work is already in the branch still shows as open there.
- Port 4747 and the compose project `fow` are the user's production, with their real History. Only the deploy runner touches them, whatever `CLAUDE.md` says about finishing a feature.
- The untracked files listed in `relay.md` are the user's: leave them as they are, and stage files by name.
- Commit in steps, so that a usage limit loses nothing.

## The check

This machine has 4 cores, and plain `npm run check` fails on timeouts under load. Run this instead, with nothing else running (no subagents, no image builds):

```bash
npm run typecheck && npm run lint && npx vitest run --maxWorkers=2 --testTimeout=60000 && npm run build
```

The check is **green** when this passes whole. Tests that pass when run alone don't make it green. A failure this branch didn't cause still blocks: say so, with what you found.

Hold your turn while it runs, in the foreground with Bash's 10-minute timeout, in parts if needed. Each time you end a turn, the coordinator is woken.

## Pass the baton

1. Write `<state>/handover/<you>.md`, within a page: what changed, decisions, findings you declined and why, what you couldn't check, what the next one must know, bugs seen and left alone.
2. Append `done <commit>` to the log.
3. Send the baton to whoever `relay.md` says: "Your turn: `<you>` is done at `<commit>`", and anything urgent. Two receivers get one message each.
4. End your turn with two or three Spanish sentences. The coordinator gets them from the app, so send it nothing else.

## Blocked

When the check can't be made green, the start checks fail, or a decision is the user's: commit what is sound, append `blocked <why>`, and message the coordinator with the question and your recommendation. Keep the baton and end your turn. The coordinator's answer resumes you.

## Resumed

If you are told to resume after a cut, compare the log, `git log` and `git status` with your role's steps, and go on from the first step not done. Uncommitted changes of your own are yours to finish.
