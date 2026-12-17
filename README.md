# fow

A personal fog-of-war world map: the Fog covers everything you haven't explored and clears around every place you've been. Domain vocabulary lives in [`CONTEXT.md`](CONTEXT.md); decisions in [`docs/adr/`](docs/adr/).

## Run it

```bash
docker compose up -d --build
```

The map is served on port 4747 of every interface (`http://<tailscale-name>:4747` from any device on the tailnet). The database lives in the `db-data` Docker volume and survives restarts. Copy `.env.example` to `.env` to change the port or the database password. The Settings (Sight Radius, Exploration Speed, accuracy threshold, Minimum Visible Size, and the distance that makes each kind of place a Known Place) are tuned in the app's Settings panel and kept in the database; changing one recomputes the map from the History, with nothing to import again. `.env` can give their initial values, used only while none are stored. On its first start the app loads its Gazetteer, the named places it knows offline, from GeoNames (download.geonames.org, about 220 MB downloaded and filtered as it arrives) in the background; the Settings panel shows how old it is and refreshes it on request. No Point is ever sent anywhere to name it. The map names only Known Places: those you've been within their kind's distance of.

## Develop

Requires Node 22.18+ (the server runs its TypeScript sources directly) and Docker (the tests start an ephemeral PostGIS).

```bash
npm install
npm run check   # type-check, lint, tests and frontend build; CI runs the same on every PR
```

Real location data never enters the repo: tests and fixtures are synthetic only (ADR 0003).

To see how the app copes with a large History, `npm run bench` imports years of a synthetic one into a throwaway PostGIS and times the Import and the Fog Query; `npm run --silent synthetic-history > Timeline-synthetic.json` writes such a History as a `Timeline.json` to import by hand. See [`docs/benchmark.md`](docs/benchmark.md).
