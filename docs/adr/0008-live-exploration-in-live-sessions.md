# Live Exploration as a Continuous Source in Live Sessions

The app records the user's Current Position every 10 seconds while it is in view (Live Exploration). Those Points are denser than the phone Timeline's, so as a Sporadic Source they would only ever form Inferred Legs, and those only up to the Inference Speed: a drive with the app open would leave a string of loose Sight Radii, none of it explored. But a Leg joins consecutive Continuous Points however much time passed between them, on purpose: the Timeline records nothing while the user stands still, so its gaps are legitimate. Browsers pause the app whenever it leaves the screen, so Live Exploration's gaps are not: opening the app in one city, closing it, and opening it hours later in another would draw an explored line between them.

So Live Exploration is a Continuous Source whose Points are grouped in Live Sessions, each one ending as soon as the app goes out of view. Within a Live Session its Points form Legs; between two Live Sessions they form no Leg, only an Inferred Leg when close enough in time and speed, like a pair with a photo. A later Import of the phone Timeline over the same hours fills the gap with Legs through its own Points, so the app's recording is improved, never contradicted, by the file.

## Considered Options

- **A Sporadic Source**, as first asked: never draws a false explored line, but leaves anything faster than walking as scattered dots, and nothing it records ever counts as explored.
- **A plain Continuous Source**: right while moving, but joins every reopening of the app to the last place it was closed with an explored line.
- **A maximum gap for every Leg**: one rule instead of Live Sessions, but it would break the Timeline, whose long gaps while standing still are true.
