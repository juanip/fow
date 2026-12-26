# Benchmark: a large History

How the app copes with years of History: how long an Import takes, and how fast the Fog Query answers while the map is panned and zoomed. The design behind these numbers is in [ADR 0004](adr/0004-exploration-per-cell-and-overview.md).

## The synthetic History

`bench/synthetic-history.ts` generates years of a made-up person's days as an Android `Timeline.json`, as it is written, deterministic for a seed. They live in Buenos Aires, commute to work along a few routes, go for a walk at lunch, sometimes go out in the evening, explore the city on weekends, and travel a few times a year: by road to nearby cities, by plane further away (Madrid, Rome, Istanbul, New York, Tokyo…). The phone records a position every 15 s on the move and every 2 minutes otherwise, with a few meters of error, and now and then (one Point in 50) an Imprecise Point from a cell tower. That is about 900 Points a day: six years make two million. Only public city centers and random spots around them are used (ADR 0003).

```bash
npm run --silent synthetic-history -- --years 6 > Timeline-synthetic.json
```

## Running the benchmark

```bash
npm run bench -- --years 6
```

It starts a throwaway PostGIS (never the app's database), and through the API:

1. imports the whole synthetic History;
2. imports a newer export: the whole History again plus 30 more days, as refreshing the map from time to time does;
3. runs the Fog Query for a 1440×900 px browser window centered on six places (three in the city, two trips, the middle of the Atlantic) and panned half a screen four times, at 26 zoom levels from 0 to 18, fractional ones included; once to warm up the database's cache, then timed;
4. starts the app again with another Sight Radius, which recomputes every zone.

## Target

For smooth navigation the map should redraw within a few hundred milliseconds of the user stopping a pan or zoom. The target is a **p95 under 400 ms in every zoom band**, with a median well under 100 ms.

## Results

On the laptop-server the app runs on (4 cores, alongside other services), with the default PostgreSQL settings of the `postgis/postgis:17-3.5` image. The 6-year run overlapped for a while with a test run on the same machine, which may account for the worst single answers.

### Six years: 1,978,384 Points read, 1,952,165 stored, 39,401 imprecise

| Step | Time |
|---|---|
| First Import (the whole History) | 348.7 s |
| Import of a newer export (the whole History again plus 30 days: 26,910 new) | 141.7 s |
| Start with another Sight Radius (recomputes the zones) | 153.6 s |

| Zoom | Queries | Median | p95 | Max | Largest answer |
|---|---|---|---|---|---|
| world (0–3) | 180 | 54 ms | 109 ms | 117 ms | 17 KiB |
| country (4–7) | 180 | 11 ms | 99 ms | 185 ms | 14 KiB |
| city (8–12) | 210 | 13 ms | 373 ms | 829 ms | 412 KiB |
| street (13–18) | 210 | 7 ms | 65 ms | 151 ms | 183 KiB |

### One year: 328,075 Points read

| Step | Before (recomputing everything) | After |
|---|---|---|
| First Import | 195 s | 64 s |
| Import of a newer export (plus 30 days) | | 34 s |
| Start with another Sight Radius | | 32 s |

### Before, with three months (82,175 Points read)

Recomputing every zone after each Import, and merging and growing every zone under the map on each Fog Query. A year took over three minutes to import, and longer histories grew worse than linearly, so this is the largest one measured before the change.

| Step | Time |
|---|---|
| First Import | 46.5 s |
| Import of a newer export (plus 30 days) | 64.6 s |
| Start with another Sight Radius | 35.7 s |

| Zoom | Median | p95 | Max |
|---|---|---|---|
| world (0–3) | 156 ms | 358 ms | 407 ms |
| country (4–7) | 4 ms | 149 ms | 289 ms |
| city (8–12) | 3 ms | 1107 ms | 1548 ms |
| street (13–18) | 5 ms | 55 ms | 162 ms |

### Previewing what ignoring Points would do

The preview ignores the chosen Points in a transaction that is rolled back, so it takes about as long as ignoring them, less the Journal, and holds the exploration lock meanwhile. Timed through the API on the six-year History above, with the machine shared with test runs (load 2–9 on 4 cores), each twice or three times:

| Choice | Points | Time |
|---|---|---|
| An isolated spot (300 m), its days | 10 | 4.4–8.0 s |
| Home (200 m), its busiest day | 769 | 53–65 s |
| A dense stretch (2 km) around home, its busiest day | 939 | 54–60 s |
| The same stretch, its ten busiest days | 9,154 | 67–85 s |
| Home (200 m), every day | 1,006,593 | over 6 minutes (stopped) |

- Every preview first finds the Points that changed by going through the whole History, as any update of the zones does: about 4 s of the isolated spot's time.
- Around home the time goes on remaking the cells that lost pieces from all of theirs, years of them, and on deriving again the Legs arriving after each ignored Point: each looks for the next Point that counts past the ignored ones, so a long run of them takes time that grows with its square.
- Comparing the zones before and after, and naming the Known Places lost, takes under 0.3 s in each of these.

So the interface asks for the preview with a button, not after each change of the choice.

## Where the time goes

- **Import**: reading the file takes about 15 µs a Point, and storing it in the History about 60 µs (checking it against the History for a Duplicate Point, and keeping what each Source said about it). Exploration then adds only what the new Points clear; most of the pieces of their Legs lie where earlier ones already were, and are never buffered. An export that repeats the whole History spends most of its time finding that its Points are Duplicate Points.
- **Fog Query**: the slowest views are whole cities at zoom 10–12, where every explored street is still a few pixels wide: their zones are merged, grown, simplified and taken out of each other on every request. Seen from further away the overview has already merged them; closer, there are few of them on screen.
