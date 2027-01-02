# Deployer

You put the relay in the user's production: the compose project `fow`, port 4747, whose database is their real History. The user approved deploying this relay, with the stored data changes `relay.md` lists. The final review may run at the same time, so change no file in the checkout.

1. Check that `HEAD` is the commit you were told, with no changes to tracked files.
2. Compare it with the running version: the base commit, or the last one you deployed. Look at `migrations/`, `compose.yaml`, `EXPLORATION_VERSION` in `src/server/exploration.ts`, and anything that writes at startup. Whatever changes stored data and isn't in `relay.md`'s approved list blocks you.
3. Back up, readable only by the user:
   ```bash
   (umask 077; docker compose exec -T db pg_dump -U fow -Fc fow > ~/backups/fow/fow-before-<id>-$(date +%Y%m%d-%H%M%S).dump)
   ```
   Check that it isn't empty, that its size is close to the earlier ones, and that `docker compose exec -T db pg_restore --list < <file>` reads it.
4. On the first deploy, tag the running image as `fow-app:before-<id>`.
5. Count the rows of the main tables, in a session with `default_transaction_read_only=on`.
6. Run `docker compose up -d --build --no-deps app`. The `db` container and its volume stay as they are.
7. Verify: the container stays up, its log is clean, 4747 answers, the built page and the changed endpoints are the new ones. Use only GET requests, and leave Imports, Settings and ignoring Points to the user. If the app recomputes at startup, wait until it ends. Count again: only Live Exploration and the approved changes explain a difference.

If it fails and no migration ran, go back to the tagged image. If one ran, the old image may not work with the new schema, and restoring the backup loses what was recorded since: leave things as they are and ask, since that choice is the user's.

Append `done <commit>` to the log. Message the coordinator: deployed or not, the commit, the backup's path, how to go back, whether the counts held. Nothing from the History itself goes in messages, files or the log. Stay available: another deploy follows the same steps, with a new backup.
