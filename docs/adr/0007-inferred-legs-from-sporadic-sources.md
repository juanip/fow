# Inferred Legs from Sporadic Sources, shown as their own certainty

Sporadic Sources (a photo library) left the map dotted with loose Sight Radii: a day walking a city with a camera showed as a scatter of disks, though the user plainly walked between them. Joining every pair of consecutive photos as Legs would paint places never visited (photos days apart, a taxi across town), which is why Sporadic Sources take no part in Legs. So consecutive Points with at least one from no Continuous Source are joined by an Inferred Leg only when recorded close enough in time and slow enough to have been covered on foot or by local transport (the Inference Window and Inference Speed, initially 30 minutes and 30 km/h), and what they clear is an Inferred Zone of its own: half-cleared, between the Explored Zone and the Transit Zone (which moves from 50% to 70% Fog to leave room), and making no place known. The map stays faithful by showing what it deduced as deduced, rather than by refusing to deduce.

The thresholds come from the user's own History, measured in aggregate only (ADR 0003): in one city, of ~470 consecutive pairs with a photo, ~40 were over 200 m apart within an hour; most of those were walkable or tram-paced, and about a third were photos taken seconds apart yet hundreds of metres away, a stray position rather than a move. Hence pairs recorded at the same moment form no Inferred Leg, unlike Legs, where such a pair is too fast only when over 100 km apart (ADR 0010).

## Considered Options

- **Routing between photos** along streets with an offline router: truer paths (no lines across water or blocks), but a routing engine and its data to host and refresh. An Inferred Leg can be routed later without changing what it means.
- **Purely spatial joins** (morphological closing, metaballs, a concave hull per day): cheap and pretty, but they join photos years apart that happen to lie close, so they say nothing true about where the user went.
- **Inferred Legs counted as explored**: simpler, but it would blur the promise of the Explored Zone and make Known Places and Journal Entries out of guesses.
