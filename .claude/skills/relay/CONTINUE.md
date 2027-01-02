# Continue a relay

For after a usage limit, a restart, or a relay gone quiet. The user may be in a new session: then you become the coordinator, so put your own id in `relay.md`.

1. Find the open relay in `~/.local/state/fow-relay/`. With several, ask which. Read `relay.md` and `log.md`.
2. Find who holds the baton: the first runner in order that isn't `done`. During the last stretch, the final reviewer and the deployer can both hold it.
3. Compare with `git status`, `git log <base>..` and `list_sessions` with `linked: true`.

| The holder | Do |
|---|---|
| is working | Nothing |
| never `started` | Send it the baton again |
| `started`, not `done` | Tell it to resume, as `RUNNER.md` says, and name the changes left uncommitted |
| `reported` | Your decision is pending, or the user's: take it up again |
| `blocked` | Take up its question with the user |
| is archived, or doesn't react | Start a replacement with the same brief, told to resume; replace the id in `relay.md` |

If everyone is `done`, the relay waits for the user: say what there is to try, and mention `/relay cerrar`.

If this session is new, also message the runners not `done` yet that the coordinator's id changed.

Done when the holder has its message. Tell the user in two or three lines where the relay stands and what is going on now.
