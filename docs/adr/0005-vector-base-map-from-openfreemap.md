# Vector base map from OpenFreeMap

A Skin draws the base map itself (its own colours, line weights, typefaces, and the land's silhouette showing through the Fog), which raster tiles can't do, so the base map moved from OpenStreetMap's raster tiles to vector tiles in the OpenMapTiles schema, served by OpenFreeMap: free, no API key, nothing to host. Like the raster tiles before, the tile requests tell a third party which areas the user is looking at.

## Considered Options

- **Self-hosted PMTiles** (a planet or regional extract served by the app): keeps the viewed areas private and works offline, but the planet is ~100 GB to store and refresh. Rejected for now. Any OpenMapTiles-schema source can replace OpenFreeMap without touching the Skins, so this stays an open door.
- **A commercial vector provider** (MapTiler, Mapbox, Stadia): needs an API key and an account, with usage limits, for no gain over OpenFreeMap here.
