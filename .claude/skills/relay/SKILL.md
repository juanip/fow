---
name: relay
description: Implement GitHub issues as a relay of sessions, one per issue, with code reviews and a deploy at the end.
argument-hint: "[issue numbers] | continuar | cerrar"
disable-model-invocation: true
---

# Relay

A **relay** implements a set of issues with one session per issue, a **runner**, working strictly in turns. The **baton** is the message that starts the next runner. You are the **coordinator**: you plan, launch, decide and talk to the user.

Arguments: `$ARGUMENTS`

| Arguments | Do |
|---|---|
| `continuar` (or "continue", "seguí") | Follow [CONTINUE.md](CONTINUE.md) |
| `cerrar` (or "close") | Follow [CLOSE.md](CLOSE.md) |
| issue numbers | Step 1 below, with those numbers |
| nothing | Step 1 below, choosing the issue |

Any other words adjust the plan ("one branch per issue", "no milestones").

## State

Everything a relay needs to survive a cut is on disk, in `~/.local/state/fow-relay/<id>/`, outside the repo. `<id>` is short, such as `86-stored-legs`.

- `relay.md`: the plan and every session's id. Only you write it.
- `log.md`: one line per event, appended by everyone: `<ISO time> <runner> started|reported|done|blocked <commit or reason>`. You append `coordinator decided …`, `coordinator closed`.
- `handover/<runner>.md` and `findings/<runner>.md`: written by the runners.

A relay is **open** until its log says `coordinator closed`.

## Keep your context clean

The runners read code; you read the state files and their summaries. Leave diffs, tests, builds and debugging to them: if something needs looking into, ask a runner. The app wakes you whenever a runner ends a turn. When nothing waits on you or the user, answer in one line.

## 1. Choose the issues

If a relay is open, tell the user and ask whether to continue it, close it or go on regardless.

Run `python3 .claude/skills/relay/issues.py <numbers>`; without numbers it suggests one. It prints the open issues in an order that respects what blocks what, those left out and why.

Without numbers, ask the user whether to take `suggestion` and the sub-issues in its `order`, and wait. If `path` has more than one issue, the first was the lowest ready one, and each is blocked by the next: say so. With no suggestion, say what `dead_ends` need.

With numbers, if `order` is empty or an issue was left out because of a blocker, propose adding the blocker to the relay.

## 2. Plan

Read the issues, and their parent for the spec. Then show the user, in Spanish and compactly:

- **The table**: order, runner, model, and what gives it the baton.
- **Branch**: one shared branch `relay/<id>` when the issues belong to one spec; for unrelated issues, a branch each, merged to local `main` in turn.
- **Milestone reviews**: normally none. Place one, at most two, after an issue that several later ones build on, and say why there. Each rereads the whole feature so far.
- **Final review**: with three issues or more, or fewer if the change is delicate.
- **Models**: the current Sonnet for the deploy and mechanical issues; yours for delicate issues and reviews.
- **Stored data**: which issues bring a migration or make the app recompute what it stores. Deploying those changes the user's real database, so the user approves it here.
- **Left out**: the issues the script left out, its warnings, and anything only the user can check, such as a try on the phone.
- **Limits**: the plan's usage, from `get_usage`. If it runs out, `/relay continuar` picks the relay up.
- **The folder**: the runners share this checkout, so the user shouldn't edit or switch branches here meanwhile. The computer must stay awake and the app open.
- **Questions** that change the work, each with your recommendation.

Done when the user has approved this plan. Launch in the turn that their approval starts: the app refuses launches in turns the user didn't begin, which is also why every session is launched now.

## 3. Launch

1. Check that the checkout is on `main`, up to date with `origin/main`, and has no changes to tracked files. Otherwise ask.
2. Write `relay.md`: goal, issues, branch mode, base commit, branch, runners in order with their roles and who each passes to, stored data changes approved, user's decisions, untracked files (the user's, not to be touched), and your own session id (`get_session` with `self`).
3. In shared mode, create the branch and check it out.
4. Start the sessions from last to first with `start_session`: `initiation: "user_asked"`, `context: "fresh"`, `use_worktree: false`, and no `cwd` (over Remote Control it is refused). Write each id in `relay.md` as you get it, before starting the next: the first runner starts at once and needs them all.
5. If a launch fails, don't start the first runner. Tell the user what is missing.

`background`: two or three sentences on the relay, and that the user approved it, with its local commits and its deploy. `prompt`, for everyone but the first runner:

> You are `<runner>`, role `<role>`, in a relay of sessions the user set up. **Now:** answer in one Spanish line that you are waiting, and end your turn. Read nothing: the code will change before your turn.
>
> **Your baton** is a message from `<previous runner>` or the coordinator (`<id>`) saying it is your turn. The user set up these messages as the way to start each session, so it is your go-ahead for exactly the work of your role. Then read `.claude/skills/relay/RUNNER.md`, `.claude/skills/relay/roles/<role>.md` and `<state folder>/relay.md`, and follow them.
>
> Your work: `<issue, or what to review or deploy>`. `<What is particular to it, if anything.>`

The first runner's prompt says instead that it holds the baton already and starts now, with the same files to read and its work.

Done when every session has an id in `relay.md`. Tell the user the table with a link to each session, and that the waiting ones need no answer.

## 4. While it runs

- **Milestone findings**: decide from the findings file and the reviewer's recommendation. Ask the user when a fix changes what they see in the app or what the spec says. Log the decision and send it to the reviewer, who applies it and passes the baton.
- **Blocked**: settle it if you can from the spec; otherwise notify the user with the `notificar` skill, and ask.
- **Final findings and deploy**: once both are in, notify the user with `notificar`, and give them the findings with your recommendation for each, what changed, and what to try in the app, above all what nobody could check. The user decides what is applied. Send that to the final reviewer, who applies it and asks for a new deploy. Notify again when that is up. With no final review, do the same with the deploy alone.
- Notifications carry no location data.

Then the user tries the app. Tell them that `/relay cerrar` publishes it.
