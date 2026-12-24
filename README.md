# fow

A personal fog-of-war world map: the Fog covers everything you haven't explored and clears around every place you've been. Domain vocabulary lives in [`CONTEXT.md`](CONTEXT.md); decisions in [`docs/adr/`](docs/adr/).

## Run it

```bash
docker compose up -d --build
```

The map is served on port 4747 of every interface (`http://<tailscale-name>:4747` from any device on the tailnet). The database lives in the `db-data` Docker volume and survives restarts. Copy `.env.example` to `.env` to change the port or the database password. The Settings (Sight Radius, Exploration Speed, Inference Window and Inference Speed, accuracy threshold, Minimum Visible Size, Merge Distance, and the distance that makes each kind of place a Known Place) are tuned in the app's Settings panel and kept in the database; changing one redraws the map from the History, with nothing to import again. `.env` can give their initial values, used only while none are stored. On its first start the app loads its Gazetteer, the named places it knows offline, from GeoNames (download.geonames.org, about 220 MB downloaded and filtered as it arrives) in the background; the Settings panel shows how old it is and refreshes it on request. No Point is ever sent anywhere to name it. The map names only Known Places: those you've been within their kind's distance of. The Settings panel's Connectors link an Immich server (alias, address, API key, and whether its Points are a Continuous or a Sporadic Source), with a read-only connection test; the key is kept in the database and never shown again. From the app's container, an Immich on the same machine is at `http://host.docker.internal:2283`, which the form suggests (`FOW_IMMICH_ADDRESS` in `.env` changes it). The key needs the `asset.read` permission.

## Install it on a phone

Terra Cognita installs as an app, on a phone's home screen, opening full screen. Browsers only install an app served over HTTPS (not from `http://<tailscale-name>:4747`), so serve it over HTTPS first. On a tailnet, with HTTPS certificates enabled in its DNS settings, [`tailscale serve`](https://tailscale.com/kb/1312/serve) on the machine running the app puts it at `https://<machine-name>.<tailnet-name>.ts.net`, for the tailnet's devices only:

```bash
tailscale serve --bg 4747
```

On Linux this needs `sudo`, unless `sudo tailscale set --operator=$USER` has let your user manage Tailscale. With `--bg` the setting is kept across restarts of Tailscale and of the machine; `tailscale serve status` shows it, and `tailscale serve --https=443 off` takes it away.

Open that address on the phone, and choose *Install app* (Chrome on Android) or *Add to Home Screen* (Safari on iOS). The app keeps only its own page and files on the phone; the map, its tiles and the History always come from the server, so it needs a connection to it.

While the app is in view, the screen stays on and the phone doesn't lock by itself (the power button still locks it); out of view, the phone's own timeout applies again. This takes HTTPS (or localhost) and a browser with the Screen Wake Lock API, and can be turned off on each device in the Settings panel.

## Develop

Requires Node 22.18+ (the server runs its TypeScript sources directly) and Docker (the tests start an ephemeral PostGIS).

```bash
npm install
npm run check   # type-check, lint, tests and frontend build; CI runs the same on every PR
```

Real location data never enters the repo: tests and fixtures are synthetic only (ADR 0003).

To see how the app copes with a large History, `npm run bench` imports years of a synthetic one into a throwaway PostGIS and times the Import and the Fog Query; `npm run --silent synthetic-history > Timeline-synthetic.json` writes such a History as a `Timeline.json` to import by hand. See [`docs/benchmark.md`](docs/benchmark.md).

### Icons

The app's icons are drawn in `src/web/public/icons/icon.svg` and, for phones that crop icons to their own shape, `icon-maskable.svg`. The PNG icons are rendered from them at the size each file's name says (`apple-touch-icon.png`, 180 px, from the maskable one), for example with headless Chromium on a page that shows only the SVG at that size, such as `page.html` holding `<body style="margin:0"><img src="icon.svg" width="512" height="512">`:

```bash
chromium --headless --hide-scrollbars --default-background-color=00000000 --window-size=512,512 --screenshot=icon-512.png page.html
```
