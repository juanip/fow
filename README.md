# fow

A personal fog-of-war world map: the Fog covers everything you haven't explored and clears around every place you've been. Domain vocabulary lives in [`CONTEXT.md`](CONTEXT.md); decisions in [`docs/adr/`](docs/adr/).

## Run it

```bash
docker compose up -d --build
```

The map is served on port 4747 of every interface (`http://<tailscale-name>:4747` from any device on the tailnet). The database lives in the `db-data` Docker volume and survives restarts. Copy `.env.example` to `.env` to change the port, the database password or the Settings (Sight Radius, Exploration Speed, accuracy threshold and Minimum Visible Size). Changed Settings take effect on `docker compose up -d app`, which recomputes the map from the History.

## Develop

Requires Node 22.18+ (the server runs its TypeScript sources directly) and Docker (the tests start an ephemeral PostGIS).

```bash
npm install
npm run check   # type-check, lint, tests and frontend build; CI runs the same on every PR
```

Real location data never enters the repo: tests and fixtures are synthetic only (ADR 0003).
