# Offline Gazetteer from GeoNames; the History never goes to a geocoder

The Journal and the Known Places need to name the places in the whole History, server-side. Sending Points to a geocoding service (Nominatim, Google, Mapbox) would hand the user's real History to a third party, which ADR 0003's privacy stance rules out. So the app keeps its own Gazetteer, loaded from GeoNames' free dumps: `cities500` (places of 500+ inhabitants, ~14 MB zipped) for kinds, positions and time zones, plus the Spanish and English names filtered out of `alternateNamesV2` (~205 MB zipped, downloaded only while loading and never stored whole). The stored Gazetteer must stay well under 200 MB; growing past that needs a new decision. The same time zones give each Point its local day for the Journal, since the History only keeps instants.

## Considered Options

- **An online geocoder**: no data to keep, but every Point (or every day's position) leaves the machine. Rejected.
- **Place names from the base map's vector tiles**: already on screen, but only for the area being viewed and only in the browser, so the server can't build a Journal from them.
- **A full GeoNames or OpenStreetMap extract**: finer coverage, but gigabytes to keep for no gain at city and town level.

## Consequences

GeoNames changes daily (renamed places and countries, new towns), so the Gazetteer needs a way to be refreshed; the Journal and the Known Places are derived from it and the History, so they follow without a new Import, with one exception: a place already in the Journal keeps the names it had when it entered it, so a refresh never rewrites the chronicle. The refresh is manual (the Settings show how old the Gazetteer is), as names change rarely.
