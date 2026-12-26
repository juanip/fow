# Points are ignored, never deleted

The user can take Points out of everything the app shows: a visit a Source got wrong, or one they just don't want there. Deleting them wouldn't last. An Import is idempotent because it compares each Point it reads with those already in the History, so a deleted Point would come back as new with the next Import of the same phone Timeline, which the user imports again and again.

So the Point stays in the History, marked as an Ignored Point. The Fog, the Legs, the Known Places and the Journal are derived as if it had never been recorded, and a later Import finds it there and takes the incoming one for a Duplicate Point, which leaves it ignored. The cost is that ignoring is not erasing: the position and its metadata are still in the database.

## Considered Options

- **Deleting the Point**: the simplest to derive everything from, but the next Import undoes it.
- **Deleting it and remembering what was deleted**: survives the Import, but the memory needs the time and position of each deleted Point to recognise it, so it would hold the same data in a second place, with the matching of Duplicate Points repeated there.
- **A rule about the place** ("I was never here"): would also cover Points still to come, but would hide a real visit made later, and couldn't ignore a spot on one date and keep it on another.
