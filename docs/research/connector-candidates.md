# Connector candidates: a feasibility survey

**Researched:** 2026-12-18. **Scope:** a broad list of data sources that could become Connectors for Terra Cognita, with a very high-level feasibility check of each. This is not an integration design. Favourites get researched in depth later.

**Method:** each claim was checked against a primary source where one could be found: official API references, developer portals, official help or export pages, project READMEs and specs. Where only community posts, press or third-party tools said something, the entry says so or marks it **unverified**. Nothing here was tested against a real account, and no real location data was used (ADR 0003).

**Vocabulary** follows `CONTEXT.md`. A *Continuous Source* has Points dense enough to form Legs; a *Sporadic Source* has loose moments that only clear their Sight Radius. Today Terra Cognita has two Connectors: the file upload (Android Google Maps Timeline export, a Continuous Source) and a linked Immich server (a Sporadic Source).

**Access methods used below:**

- **File**: a one-off file the user downloads elsewhere and uploads through the file Connector.
- **Pull**: a linked service that Terra Cognita calls (server API, token or OAuth).
- **Push**: the phone or service sends Points to Terra Cognita as they happen. No current Connector works this way. It would need an ingest endpoint reachable from the phone, and it only brings Points from the day it is set up.

**Verdicts:** *Easy* (documented, personal access, small parser), *Moderate* (works, but with paperwork, an unstable or partial API, or a messy format), *Hard* (partner approval, paywall, unofficial API, or needs a native app), *Not possible* (no route to the data today).

## Summary table

| # | Candidate | Platform | Access | Kind | Verdict |
|---|---|---|---|---|---|
| 1 | Google Maps Timeline export (iOS) | iOS | File (`location-history.json`) | Continuous | Easy |
| 2 | Apple Health "Export All Health Data" | iOS | File (XML, zip) | Continuous (workouts only) | Moderate |
| 3 | Apple Photos library (Mac export, osxphotos, privacy.apple.com) | iOS/macOS | File (photos with EXIF) | Sporadic | Moderate |
| 4 | Apple Significant Locations / Maps Visited Places | iOS | none | n/a | Not possible |
| 5 | Apple Find My | iOS | none | n/a | Not possible |
| 6 | Overland | iOS | Push (GeoJSON over HTTP) | Continuous | Easy |
| 7 | OwnTracks app, HTTP mode | iOS, Android | Push (JSON over HTTP) | Continuous | Easy |
| 8 | Arc Timeline | iOS | File (GPX or JSON) | Continuous | Easy (via GPX) |
| 9 | Gyroscope, Rever, Life Cycle and similar life-loggers | iOS | unverified | Continuous | unverified |
| 10 | OwnTracks Recorder | self-hosted | Pull (`/api/0/locations`) | Continuous | Easy |
| 11 | Traccar | self-hosted | Pull (`/api/positions`) | Continuous | Easy |
| 12 | Dawarich | self-hosted | Pull (`/api/v1/points`) | Continuous | Easy |
| 13 | Reitti | self-hosted | Pull (read API unverified) | Continuous | Moderate |
| 14 | PhoneTrack (Nextcloud) | self-hosted | File (GPX export) | Continuous | Easy (via GPX) |
| 15 | GPSLogger | Android | File (GPX/KML/CSV/NMEA) or Push (custom URL) | Continuous | Easy |
| 16 | μlogger | Android + self-hosted | File (GPX/KML export) | Continuous | Easy (via GPX) |
| 17 | Home Assistant (`device_tracker` / `person` history) | self-hosted | Pull (REST history) | Continuous (coarse) | Moderate |
| 18 | wanderer | self-hosted | Pull (REST, API tokens) | Continuous | Moderate |
| 19 | TeslaMate | self-hosted | Pull (PostgreSQL) or MQTT | Continuous | Moderate |
| 20 | PhotoPrism | self-hosted | Pull (`/api/v1/photos`) | Sporadic | Easy |
| 21 | LibrePhotos | self-hosted | Pull (DRF API, fields unverified) | Sporadic | Moderate |
| 22 | Nextcloud Photos / Memories | self-hosted | Pull (WebDAV + EXIF) | Sporadic | Moderate |
| 23 | Synology Photos | self-hosted (NAS) | Pull (unofficial `SYNO.Foto`) | Sporadic | Hard |
| 24 | Ente Photos | cloud or self-hosted, E2EE | File (export with JSON sidecars) | Sporadic | Moderate (file) / Hard (live) |
| 25 | Piwigo | self-hosted | Pull (`ws.php`, API keys) | Sporadic | Moderate |
| 26 | Lychee | self-hosted | Pull (API token) | Sporadic | Moderate |
| 27 | Google Photos Library / Picker API | cloud | Pull | Sporadic | Not possible |
| 28 | Google Maps Timeline, cloud side | cloud | none | n/a | Not possible |
| 29 | Google Data Portability API (Maps) | cloud | Pull | n/a | Not possible (no Timeline) |
| 30 | Google Fit REST API | cloud | Pull | Continuous | Not possible |
| 31 | Fitbit Web API → Google Health API | cloud | Pull (Google OAuth) | Continuous | Hard |
| 32 | Android Health Connect (exercise routes) | Android | on-device only | Continuous | Hard |
| 33 | Strava API | cloud | Pull (OAuth) | Continuous | Moderate (paywalled) |
| 34 | Strava bulk export | cloud | File (archive) | Continuous | Easy (contents unverified) |
| 35 | Garmin Connect Personal API | cloud | Pull (personal API key) | Continuous | Moderate |
| 36 | Garmin Connect data export | cloud | File (FIT in zip) | Continuous | Easy |
| 37 | Polar AccessLink | cloud | Pull (OAuth) | Continuous | Moderate (going forward only) |
| 38 | Suunto API | cloud | Pull (partners only) | Continuous | Not possible (personal use) |
| 39 | COROS API | cloud | Pull (partners only) | Continuous | Hard |
| 40 | Wahoo Cloud API | cloud | Pull (approval) | Continuous | Hard |
| 41 | komoot | cloud | no public API | Continuous | Hard |
| 42 | Ride with GPS API | cloud | Pull (API key / OAuth) | Continuous | Moderate |
| 43 | Wikiloc, AllTrails | cloud | no public API found | Continuous | Hard (use GPX) |
| 44 | Foursquare Swarm check-ins | cloud | Pull (OAuth), Push (User Push) | Sporadic | Moderate |
| 45 | Flickr | cloud | Pull (signed API) | Sporadic | Moderate |
| 46 | Dropbox (photo EXIF) | cloud | Pull (OAuth) | Sporadic | Moderate |
| 47 | OneDrive (photo location facet) | cloud | Pull (Microsoft Graph) | Sporadic | Moderate |
| 48 | Life360 | cloud | no public API found | Continuous | Not possible |
| 49 | Polarsteps | cloud | File (`locations.json`) | Continuous (travel-grade) | Easy |
| 50 | Mapillary (own uploads) | cloud | Pull (Graph API token) | Sporadic or Continuous | Moderate |
| 51 | OpenStreetMap GPS traces (own) | cloud | Pull (API 0.6, OAuth 2) | Continuous | Easy |
| 52 | TripIt | cloud | Pull (OAuth 1.0a) | Continuous (flight Legs) | Moderate |
| 53 | Flighty | iOS | no export found | Continuous (flights) | unverified |
| 54 | App in the Air | cloud | shut down | n/a | Not possible |
| 55 | Flight logs as CSV (OpenFlights, myFlightRadar24) | cloud | File (CSV) | Continuous (flights) | unverified |
| 56 | OpenSky Network (own flights) | cloud | Pull | Continuous | Hard (terms) |
| 57 | Tesla Fleet API | cloud | Pull (paid) | Continuous | Hard |
| 58 | APRS via aprs.fi | cloud | Pull | Continuous | Not possible (no archiving) |
| 59 | GPX 1.1 | file | File | Both | Easy |
| 60 | KML / KMZ | file | File | Both | Moderate |
| 61 | GeoJSON | file | File | Both | Moderate |
| 62 | FIT | file | File | Continuous | Easy |
| 63 | TCX | file | File | Continuous | Easy (schema unverified) |
| 64 | CSV | file | File | Both | Moderate |
| 65 | NMEA 0183 logs | file | File | Continuous | Moderate |
| 66 | Legacy Google Takeout Location History (`Records.json`, Semantic) | file | File | Continuous | Easy |
| 67 | Google Photos Takeout (JSON sidecars) | file | File | Sporadic | Moderate |
| 68 | Folder of photos (EXIF GPS) | file | File | Sporadic | Easy |
| 69 | Facebook "Export your information" | GDPR | File (JSON) | Sporadic | unverified |
| 70 | Instagram data download | GDPR | File (JSON) | Sporadic | unverified |
| 71 | Snapchat "My Data" | GDPR | File (zip) | unverified | unverified |
| 72 | X / Twitter archive | GDPR | File | Sporadic (pre-2019 only) | Moderate |
| 73 | Uber rider data download | GDPR | File | Sporadic | Moderate (coordinates unverified) |
| 74 | Airbnb / Booking.com exports | GDPR | File | Sporadic | unverified |
| 75 | Telecom / transit-card records | GDPR | File (varies) | Sporadic | unverified |

## 1. iPhone / iOS

Apple offers no Timeline-style export, so iOS coverage comes from Google's app, from Apple's file exports (Health, Photos), and from third-party loggers.

**1. Google Maps Timeline export (iOS).** Google Maps app → profile → Settings → Location & Privacy → "Export Timeline data" → Save to Files gives a JSON file named `location-history.json`. Timeline lives on the device; an optional encrypted cloud backup exists only to restore to another device. *Kind:* Continuous. *Shape:* whatever history is on the device. Whether the iOS file has the same structure as the Android on-device export that Terra Cognita already parses is **unverified**; check it with a synthetic sample. *Verdict:* **Easy**, likely a small variant of the existing Timeline parser. Sources: [Google Maps Help, iPhone tab](https://support.google.com/maps/answer/6258979?hl=en&co=GENIE.Platform%3DiOS), [On-device Timeline](https://support.google.com/maps/answer/14169818).

**2. Apple Health export.** Health → profile → "Export All Health Data" exports health and fitness data "in XML format". Apple's page doesn't say whether workout routes come as separate GPX files inside the zip; that is widely reported but **unverified** from Apple. On the device, HealthKit stores routes as `HKWorkoutRoute` series of `CLLocation`, which carry timestamp and horizontal accuracy, but reading them needs a native app. *Kind:* Continuous, workouts only. *Shape:* full history. *Verdict:* **Moderate**: a one-off, possibly very large archive. Sources: [iPhone User Guide, share health data](https://support.apple.com/guide/iphone/share-your-health-data-iph5ede58c3d/ios), [HKWorkoutRoute](https://developer.apple.com/documentation/healthkit/hkworkoutroute), [Reading route data](https://developer.apple.com/documentation/healthkit/reading-route-data).

**3. Apple Photos library.** There is no public iCloud Photos API. Routes out are file exports: Photos for Mac "Export Unmodified Original", where whether location is kept depends on a Photos setting (exact behaviour **unverified**); privacy.apple.com, where photos and videos come "in their original formats"; or [osxphotos](https://github.com/RhetTbull/osxphotos) (MIT), which reads the macOS Photos database and can write GPS into exported files or report it as JSON. All of these end up as the photo-folder Source (#68). *Kind:* Sporadic. *Verdict:* **Moderate**. Sources: [Export on Mac](https://support.apple.com/guide/photos/export-photos-videos-slideshows-and-memories-pht6e157c5f/mac), [Get a copy of your data](https://support.apple.com/en-us/102208).

**4. Significant Locations / Apple Maps Visited Places.** Apple says both are end-to-end encrypted and "cannot be read by Apple". Neither Apple page mentions any export. *Verdict:* **Not possible**. Sources: [Location Services & Privacy](https://www.apple.com/legal/privacy/data/en/location-services/), [Apple Maps & Privacy](https://www.apple.com/legal/privacy/data/en/apple-maps/), [Personal Safety guide](https://support.apple.com/guide/personal-safety/keep-your-location-history-private-in-maps-ipsae6d4500b/web).

**5. Find My.** No public API for location history was found in Apple's developer documentation, only forum threads where developers fail to find one. *Verdict:* **Not possible**. Source: [Developer Forums thread](https://developer.apple.com/forums/thread/680536).

**6. Overland (iOS, Apache-2.0).** A background GPS logger that POSTs batches to any HTTP endpoint: `{"locations": [GeoJSON Feature…]}`. Each Feature has `timestamp` (ISO 8601), `horizontal_accuracy`, speed, motion and more. The server must answer `{"result":"ok"}` (or any 2xx, if the user enables that option); otherwise the app keeps the data and retries. Points are buffered offline. *Kind:* Continuous. *Shape:* going forward only, accuracy included. *Verdict:* **Easy** to receive, but needs a Push Connector. Sources: [Overland-iOS README](https://github.com/aaronpk/Overland-iOS), [Overland API](https://overland.p3k.app/api).

**7. OwnTracks app, HTTP mode (iOS and Android, open source).** POSTs JSON to `http[s]://[user[:password]@]host[:port]/path` with Basic auth; any server will do. A location payload has `tst` (epoch seconds of the fix), `lat`, `lon` and `acc` (metres, optional). Payloads queue while the endpoint is unreachable. *Kind:* Continuous. *Shape:* going forward only. *Verdict:* **Easy** (Push). Sources: [HTTP mode](https://owntracks.org/booklet/tech/http/), [JSON format](https://owntracks.org/booklet/tech/json/), [Booklet](https://owntracks.org/booklet/).

**8. Arc Timeline (iOS, subscription).** Exports trips, days, weeks, months or years as GPX, plus "automated daily and monthly exports in GPX format or full detail JSON files". The app needs a free trial, a subscription or a lifetime purchase. *Kind:* Continuous. *Verdict:* **Easy** through the GPX Source (#59); the JSON is richer but undocumented. Source: [App Store listing](https://apps.apple.com/us/app/arc-timeline-trips-places/id1063151918).

**9. Gyroscope, Rever, Life Cycle and other "Moves-alikes".** No primary documentation of a location export or API was found. **unverified**; low priority.

Strava, Garmin and other fitness services work on iOS too; see section 4.

## 2. Self-hosted location trackers and servers

**10. OwnTracks Recorder.** `GET /api/0/locations?user=…&device=…&from=…&to=…&format=…` returns stored history as `json` (default), `csv`, `geojson`, `geojsonpoi`, `xml` or `linestring`. `/api/0/list` discovers users and devices. *Kind:* Continuous. *Shape:* full backfill, with `tst` and `acc`. *Verdict:* **Easy**, a natural sibling of the Immich link. Sources: [Recorder README](https://github.com/owntracks/recorder), [Recorder API.md](https://github.com/owntracks/recorder/blob/master/API.md).

**11. Traccar.** `GET /api/positions?deviceId=…&from=…&to=…` (ISO 8601); `/positions/gpx`, `/kml` and `/csv` also exist. Auth is Basic or a bearer API key. `Position` has `fixTime` and `accuracy` ("estimated positional accuracy in meters when provided"). *Kind:* Continuous. *Shape:* full backfill. *Verdict:* **Easy**. Source: [Traccar OpenAPI spec](https://github.com/traccar/traccar/blob/master/openapi.yaml).

**12. Dawarich (AGPL-3.0).** A self-hosted Google Timeline alternative. Its OpenAPI spec has `GET /api/v1/points` with `api_key`, `start_at`, `end_at` and paging. It ingests from OwnTracks, Overland, GPSLogger, PhoneTrack, Home Assistant, Google Timeline/Takeout, Strava, Immich, GPX and GeoJSON, and exports GeoJSON or GPX. *Kind:* Continuous. *Verdict:* **Easy**. As an aggregator it overlaps other Sources, but Duplicate Points already handle that. Sources: [README](https://github.com/Freika/dawarich), [swagger.yaml](https://github.com/Freika/dawarich/blob/master/swagger/v1/swagger.yaml), [API docs](https://dawarich.app/docs/api).

**13. Reitti (AGPL-3.0).** Ingests OwnTracks, GPSLogger, Overland, Home Assistant, REST, GPX, GeoJSON and Google exports. The README documents no API for reading raw Points back out (**unverified**). *Verdict:* **Moderate**. Source: [README](https://github.com/dedicatedcode/reitti).

**14. PhoneTrack (Nextcloud app).** Logging sessions from phone apps; "Import/export a session in GPX format". Stable 1.8.1 supports Nextcloud 34–35. A read API isn't documented in the README (**unverified**). *Verdict:* **Easy** via GPX. Sources: [README](https://github.com/julien-nc/phonetrack), [App Store](https://apps.nextcloud.com/apps/phonetrack).

**15. GPSLogger (Android, GPLv2, F-Droid).** Logs GPX, KML, CSV and NMEA. A custom URL target sends `%LAT`, `%LON`, `%TIME`, `%ACC` and more, queued while offline. Auto-upload goes to FTP, SFTP, ownCloud, Dropbox, Google Drive, OpenStreetMap and Dawarich. It left Google Play and is distributed through F-Droid and GitHub. *Verdict:* **Easy** (File now, Push later). Source: [gpslogger.app](https://gpslogger.app/).

**16. μlogger (GPL-3.0).** A PHP server with an Android client; exports GPX and KML, imports GPX. No API is documented. *Verdict:* **Easy** via GPX. Source: [ulogger-server](https://github.com/bfabiszewski/ulogger-server).

**17. Home Assistant.** `GET /api/history/period/<start>?filter_entity_id=…&end_time=…` with a long-lived bearer token. The Companion app's `device_tracker` has `latitude`, `longitude` and `gps_accuracy` (m). Updates are coarse on iOS (significant changes) and every 1–3 min on Android. **Caveat:** the recorder keeps 10 days by default (`purge_keep_days`), so backfill is shallow unless the user raised it. *Kind:* Continuous (coarse). *Verdict:* **Moderate**. Sources: [REST API](https://contributors.home-assistant.io/core/internals/rest-api/), [Companion location](https://companion.home-assistant.io/docs/core/location/), [Recorder](https://www.home-assistant.io/integrations/recorder/).

**18. wanderer (AGPL-3.0).** A self-hosted trail database: REST under `/api/v1`, API tokens since v0.19, GPX upload, and one-way Strava/komoot/Hammerhead sync plugins. Trails may be planned routes, not recorded ones, so only tracks with timestamps should become Points. *Verdict:* **Moderate**. Sources: [README](https://github.com/Flomp/wanderer), [API](https://wanderer.to/develop/api/), [Integrations](https://wanderer.to/use/integrations/).

**19. TeslaMate (AGPL-3.0).** Records "high precision drive data" into PostgreSQL and publishes to MQTT. The project asks integrations to go through MQTT. The table layout for positions is **unverified**. *Verdict:* **Moderate** (reading its database directly is brittle). Source: [README](https://github.com/teslamate-org/teslamate).

## 3. Self-hosted photo libraries besides Immich

**20. PhotoPrism.** `GET /api/v1/photos` with a bearer token or `X-Auth-Token`; app passwords work as tokens. Results include `TakenAt`, `TakenAtLocal`, `TimeZone`, `Lat` and `Lng`. The REST API is "not covered by an official deprecation policy". *Kind:* Sporadic. *Verdict:* **Easy**, closest to the Immich link. Sources: [API docs](https://docs.photoprism.app/developer-guide/api/), [search result struct](https://github.com/photoprism/photoprism/blob/develop/internal/entity/search/photos_results.go).

**21. LibrePhotos.** Actively developed; Django REST Framework with `/api/swagger`; ExifTool for metadata. The fields that carry coordinates are **unverified**. *Verdict:* **Moderate**. Source: [README](https://github.com/LibrePhotos/librephotos).

**22. Nextcloud Photos / Memories.** Memories "will automatically extract GPS data" for its map, but no public API is documented. The robust route is Nextcloud WebDAV plus parsing EXIF from the files, which costs a download per photo. *Verdict:* **Moderate**. Source: [memories.gallery](https://memories.gallery/).

**23. Synology Photos.** No official developer documentation for `SYNO.Foto` was found; only community reverse-engineered references. A fallback is pointing the photo-folder Source (#68) at the NAS share. *Verdict:* **Hard** (unofficial API). Source: [community SYNO.Foto reference](https://github.com/zeichensatz/SynologyPhotosAPI).

**24. Ente Photos (end-to-end encrypted).** Keys are derived on the client and the server never holds them, so a server-side link would need the user's key material: **Hard**, and against Ente's model. Ente's export, however, writes originals with untouched EXIF and a JSON sidecar per file in `metadata/` with `geoData` (lat/lon) and `photoTakenTime`, in Google Takeout's format. *Verdict:* **Moderate** as a File Source (shares a parser with #67). Sources: [Ente metadata FAQ](https://ente.com/help/photos/faq/metadata-and-editing), [Architecture](https://ente.com/architecture/).

**25. Piwigo.** `ws.php` web API; API keys since Piwigo 16 (header `X-PIWIGO-API` since 16.1.0). Which methods return latitude, longitude and dates is undocumented (**unverified**; the instance's `/tools/ws.htm` lists them). *Verdict:* **Moderate**. Source: [Piwigo Web API](https://github.com/Piwigo/Piwigo/wiki/Piwigo-Web-API).

**26. Lychee (MIT).** Bearer API tokens; a Map module built from EXIF GPS. Map endpoints are only described in a development PR (**unverified**). *Verdict:* **Moderate**. Sources: [API](https://lycheeorg.dev/docs/administration/api/), [Map](https://lycheeorg.dev/docs/features/map/).

## 4. Cloud services with APIs

**27. Google Photos Library / Picker API.** Since **31 March 2025** the Library API's read scopes were removed, so apps can only read media they created. The Picker API lets a user pick items, but `PickedMediaItem` has no location field, and downloading with `d` gives "all metadata except the location metadata". *Verdict:* **Not possible**; use Takeout (#67). Sources: [Library API updates](https://developers.google.com/photos/support/updates), [Picker mediaItems](https://developers.google.com/photos/picker/reference/rest/v1/mediaItems), [Picker media guide](https://developers.google.com/photos/picker/guides/media-items).

**28. Google Maps Timeline, cloud side.** Announced on 12 Dec 2023 and rolled out through 2024: Timeline is saved on the device, and backups are encrypted so Google can't read them. There is no web Timeline. Community threads say Takeout no longer offers Timeline data beyond "Records" (**not confirmed officially**). *Verdict:* **Not possible**; use the device export (#1). Sources: [Google blog](https://blog.google/products/maps/updates-to-location-history-and-new-controls-coming-soon-to-maps/), [On-device Timeline](https://support.google.com/maps/answer/14169818).

**29. Google Data Portability API.** Its Maps schema covers commute routes, labelled places, contributions and so on, but no Timeline or Location History. Apps also need Google verification. *Verdict:* **Not possible** for Points. Sources: [Maps schema](https://developers.google.com/data-portability/schema-reference/maps), [Overview](https://developers.google.com/data-portability/user-guide/overview).

**30. Google Fit REST API.** No new sign-ups since **1 May 2024**; Google will consolidate around the Google Health app "over the course of 2027" and deprecate the Fit APIs with advance notice. *Verdict:* **Not possible**. Source: [Fit migration FAQ](https://developer.android.com/health-and-fitness/health-connect/migration/fit/faq).

**31. Fitbit Web API → Google Health API.** Support ended **30 Sep 2026**; the API and Fitbit OAuth were **turned off on 2 Nov 2026** and now return HTTP 410. Its successor, the Google Health API, exposes "GPS data based on a recorded exercise exposed in TCX format" through Google OAuth. Whether a personal app needs Google's verification is **unverified**. *Verdict:* **Hard**. Sources: [About the Google Health API](https://developers.google.com/health/about), [Release notes](https://developers.google.com/health/release-notes).

**32. Android Health Connect (exercise routes).** On-device storage. Reading another app's route needs `READ_EXERCISE_ROUTES`, which the user grants per route or in settings, and a native Android app. *Verdict:* **Hard** for a web app. Source: [Exercise routes](https://developer.android.com/health-and-fitness/health-connect/features/exercise-routes).

**33. Strava API.** OAuth with `activity:read` or `activity:read_all`; `GET /athlete/activities` (`before`/`after`), then `GET /activities/{id}/streams` with `latlng` and `time` (seconds). Webhooks send IDs only. A new app has an athlete capacity of 1 ("Single Player Mode"); limits are 200 requests per 15 min and 2,000 per day. **Since June 2026 the Standard tier requires a paid Strava subscription**: from 1 June 2026 for new developers and from 30 June 2026 for existing ones. *Kind:* Continuous. *Verdict:* **Moderate**, behind a paywall. Sources: [API reference](https://developers.strava.com/docs/reference/), [Rate limits](https://developers.strava.com/docs/rate-limits/), [Webhooks](https://developers.strava.com/docs/webhooks/), [Developer program update](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428), [API policy](https://www.strava.com/legal/api_policy).

**34. Strava bulk export.** Settings → My Account → "Download your account" → emailed link. Strava says "every athlete can download their data for free". The help page doesn't list the archive's contents (original FIT/GPX/TCX files are **unverified**). *Verdict:* **Easy** if it holds activity files (they go through #59, #62 and #63). Source: [Strava help](https://support.strava.com/hc/en-us/articles/216918437-Exporting-your-Data-and-Bulk-Export).

**35. Garmin Connect Personal API.** New and self-service: an individual generates an API key in Garmin Connect settings, valid for 30 days to 1 year, and exchanges it for an OAuth2 access token that lasts 24 h (no refresh tokens). It is "not intended for commercial applications". Pull only. Which endpoints expose activity GPS or FIT files was **not checked** (see its Swagger). The business Developer Program (Starter) is push-only with no historical data. *Verdict:* **Moderate**, promising. Sources: [Program overview](https://developer.garmin.com/gc-developer-program/overview/), [Personal API FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/).

**36. Garmin Connect data export.** Garmin Account Data Management → Export Your Data. Activities come as FIT files in nested zips under `DI_CONNECT`. *Verdict:* **Easy** with a FIT parser (#62). Source: [Garmin support FAQ](https://support.garmin.com/en-US/?faq=W1TvTPW8JZ6LfJSfK512Q8).

**37. Polar AccessLink.** "Any registered Polar Flow user can create API client"; OAuth2; per exercise `/fit`, `/tcx` and `/gpx`. **Only exercises uploaded in the last 30 days, and after the user registered with the client**, are available. *Verdict:* **Moderate**; going forward only, so pair it with Polar's own data export for history (not checked). Source: [AccessLink docs](https://www.polar.com/accesslink-api/).

**38. Suunto.** "We currently don't offer the API access for personal use"; the API is for companies serving the public. *Verdict:* **Not possible** for a personal app. Source: [Suunto API Zone](https://apizone.suunto.com/).

**39. COROS.** The Partner API requires an established platform with a user base and a registered company. A no-approval "MCP" path is single-user, with no webhooks and no GPX export. *Verdict:* **Hard**. Sources: [Partner API Access](https://support.coros.com/hc/en-us/articles/53181766856724-Partner-API-Access), [Submit an API Application](https://support.coros.com/hc/en-us/articles/17085887816340-Submit-an-API-Application).

**40. Wahoo Cloud API.** Access by request and approval, with separate Sandbox and Production apps. Whether workouts include FIT with GPS is **unverified**. *Verdict:* **Hard**. Source: [Wahoo Cloud API](https://developers.wahooligan.com/cloud).

**41. komoot.** Komoot's support centre says there is no publicly accessible API; the page could not be fetched directly (HTTP 403), so this rests on its search snippet. Integrations are partner-only ("Profile Connect"); unofficial clients use the undocumented web API. *Verdict:* **Hard**; use GPX. Source: [komoot API (support)](https://support.komoot.com/hc/en-us/articles/10331570510618-komoot-API).

**42. Ride with GPS.** Creating an API client on your account gives an `api_key`; OAuth is recommended. Trips and track-point references exist, but their fields are **unverified**. *Verdict:* **Moderate**. Source: [Ride with GPS API](https://ridewithgps.com/api).

**43. Wikiloc, AllTrails.** No official developer API found. *Verdict:* **Hard**; per-track GPX downloads (**unverified**) go through #59.

**44. Foursquare Swarm.** `GET /v2/users/self/checkins` with user OAuth: `limit` up to 250, `offset`, `createdAt` (epoch) and `timeZoneOffset`. The documented `venue` object there has only `id` and `name`, so coordinates may need a check-in or venue details call (**unverified**). A User Push webhook delivers new check-ins. *Kind:* Sporadic. *Verdict:* **Moderate**. Sources: [Get User Checkins](https://docs.foursquare.com/developer/reference/get-user-checkins), [Authentication](https://docs.foursquare.com/developer/reference/v2-authentication).

**45. Flickr.** `flickr.photos.search` with `user_id=me`, `has_geo` and `extras=geo,date_taken`. Private photos need signed, authenticated calls, and geo queries need a limiting parameter such as a date. Community posts say key creation is disabled for free accounts; Flickr's own pages don't confirm it (**unverified**). *Kind:* Sporadic. *Verdict:* **Moderate**. Sources: [photos.search](https://www.flickr.com/services/api/flickr.photos.search.html), [API keys](https://www.flickr.com/services/api/misc.api_keys.html).

**46. Dropbox.** `include_media_info` on `list_folder` stopped working in December 2019; per-file `get_metadata` reportedly still returns MediaInfo. That rests on a Dropbox forum moderator, and the current field names are **unverified**. Alternatively, download the files and parse EXIF. *Verdict:* **Moderate**. Source: [Dropbox forum (staff)](https://www.dropboxforum.com/t5/Dropbox-API-Support-Feedback/include-media-info-quot-This-parameter-will-no-longer-have-an/m-p/386432).

**47. OneDrive.** Microsoft Graph `driveItem` has a `location` facet (`geoCoordinates`: lat/lon/alt), a `photo` facet (when and with what device) and `delta` for incremental sync. It needs a Microsoft app registration. *Kind:* Sporadic. *Verdict:* **Moderate**. Sources: [driveItem](https://learn.microsoft.com/en-us/graph/api/resources/driveitem), [geoCoordinates](https://learn.microsoft.com/en-us/graph/api/resources/geocoordinates).

**48. Life360.** The only developer material found covers advertising; a 2014 promise of a public API was never followed up in official pages. *Verdict:* **Not possible**. Source: [Life360 Ads developers](https://ads.life360.com/developers).

**49. Polarsteps.** "Download my data" (web or app) gives a zip whose `trip` folder holds `locations.json`; no GPX. *Kind:* Continuous at travel granularity. Density is unverified, so a Sporadic kind may fit better. *Verdict:* **Easy**. Source: [Polarsteps help](https://support.polarsteps.com/hc/en-us/articles/24266264821138-How-can-I-export-a-copy-of-my-data).

**50. Mapillary (own uploads).** Graph API `/images?creator_username=…&fields=captured_at,geometry,computed_geometry` with a client token. Street-level sequences are dense. *Verdict:* **Moderate** (niche). Source: [Mapillary API](https://www.mapillary.com/developer/api-documentation).

**51. OpenStreetMap GPS traces (own).** `GET /api/0.6/user/gpx_files` lists the user's traces; `GET /api/0.6/gpx/{id}/data` returns the file (`.gpx` suffix for GPX). OAuth 2 scope `read_gpx` covers private traces. Uploaded trackpoints must have timestamps. *Verdict:* **Easy** (niche). Source: [API v0.6](https://wiki.openstreetmap.org/wiki/API_v0.6).

**52. TripIt.** API v1 with OAuth 1.0a; `air` objects hold segments with start and end times, cities, airline and flight number. Airports must be turned into coordinates. Every Leg would sit above the Exploration Speed, so flights would only clear Transit Zone. *Verdict:* **Moderate**. Sources: [TripIt API docs](https://tripit.github.io/api/doc/v1/), [Python binding](https://github.com/tripit/python_binding_v1).

**53. Flighty.** Its help centre documents imports (from myFlightRadar24, OpenFlights, App in the Air and others) but no export. **unverified**. Source: [Importing flights](https://flighty.com/help/importing-flights).

**54. App in the Air.** Shut down in September 2024, according to press reports (e.g. [heise](https://heise.de/-9957708)); the official notice was not retrieved. *Verdict:* **Not possible**.

**55. Flight-log CSVs (OpenFlights, myFlightRadar24).** Flighty imports both, which suggests they export CSV, but their formats were **not checked**. Same Transit Zone notes as #52.

**56. OpenSky Network.** Flights by aircraft (ICAO24) for past days; tracks only within 30 days. The REST API is for "non-profit research and educational use"; any operational use, even internal, needs a written agreement. You would also need to know the aircraft. *Verdict:* **Hard**. Sources: [REST API](https://openskynetwork.github.io/opensky-api/rest.html), [Terms](https://opensky-network.org/about/terms-of-use).

**57. Tesla Fleet API.** Open to businesses or individuals, but paid: no free tier, a $10 monthly discount for individual developers, and a default billing limit of $0. Fleet Telemetry streams to your server. Which location fields it exposes is **unverified**. *Verdict:* **Hard**; TeslaMate (#19) is the self-hosted route. Sources: [What is Fleet API](https://developer.tesla.com/docs/fleet-api/getting-started/what-is-fleet-api), [Billing and limits](https://developer.tesla.com/docs/fleet-api/billing-and-limits).

**58. APRS via aprs.fi.** Current positions only. The terms say "Do not preload, pre-cache, or collect data using the API for archival purposes" and forbid background polling. *Verdict:* **Not possible**. Source: [aprs.fi API](https://aprs.fi/page/api).

## 5. Generic file formats (file-Connector Sources)

These are the highest-leverage Sources: one parser covers many apps.

**59. GPX 1.1.** `wpt`, `rte` and `trk/trkseg/trkpt`, each with required `lat`/`lon` (WGS84) and optional `time` (`xsd:dateTime`), `hdop` and `pdop`. Accuracy only appears as DOP, not metres. `trkpt` fits a Continuous Source and `wpt` a Sporadic one; routes have no times. *Verdict:* **Easy**. Covers Arc, GPSLogger, PhoneTrack, μlogger, Strava and Garmin single exports, OSM traces and more. Source: [GPX 1.1 schema](https://www.topografix.com/GPX/1/1/).

**60. KML / KMZ.** Placemarks take `TimeStamp`/`TimeSpan`; `gx:Track` carries per-point times (the reference lists it, but its details weren't read here). KMZ is compressed KML. Exporters vary a lot. *Verdict:* **Moderate**. Source: [KML reference](https://developers.google.com/kml/documentation/kmlreference).

**61. GeoJSON.** RFC 7946 defines **no time member**; timestamps live in `properties` by convention (Overland's `timestamp`, for example). Each producer needs its own mapping. *Verdict:* **Moderate**. Source: [RFC 7946](https://www.rfc-editor.org/rfc/rfc7946).

**62. FIT.** Garmin's binary protocol for sport devices; the SDK has an official JavaScript version. Record fields (positions and timestamps) are in the SDK's Profile; **not checked here**. *Verdict:* **Easy** with the SDK. Unlocks the Garmin export (#36) and likely Strava, Wahoo and Polar files. Source: [FIT SDK overview](https://developer.garmin.com/fit/overview/).

**63. TCX.** Garmin's XML training format, and the Google Health API's route format. The schema was **not checked**. *Verdict:* **Easy** (unverified).

**64. CSV.** No standard: a column-mapping step is needed (lat, lon, time, optional accuracy). GPSLogger and the OwnTracks Recorder emit CSV. *Verdict:* **Moderate**.

**65. NMEA 0183.** Raw receiver sentences (GPSLogger can log them). The standard is paywalled, so sentence details are **unverified** here. *Verdict:* **Moderate**.

**66. Legacy Google Takeout Location History.** Pre-2024 Takeout archives held `Records.json` (raw points with E7 integer coordinates and accuracy) and per-month Semantic Location History (`timelineObjects` with `placeVisit` and `activitySegment`). Google publishes no schema; the structure comes from community tooling (**unverified** by Google). Users who kept old Takeouts may have years of history from before the move to on-device storage. *Verdict:* **Easy**; high value for backfill. Source: [timeliner wiki (community)](https://github.com/mholt/timeliner/wiki/Data-Source:-Google-Location-History).

**67. Google Photos Takeout sidecars.** One JSON per item next to the file (e.g. `*.supplemental-metadata.json`) with `geoData` and `photoTakenTime`. Ente documents the same format. Community threads report UTC-only timestamps and items split across archive parts (**unverified** by Google). *Kind:* Sporadic. *Verdict:* **Moderate**. Shares a parser with #24. Sources: [Ente metadata FAQ](https://ente.com/help/photos/faq/metadata-and-editing), [Google Takeout help](https://support.google.com/accounts/answer/3024190).

**68. Folder of photos (EXIF GPS).** EXIF has `GPSLatitude`/`GPSLongitude` (+Ref), `GPSDateStamp`/`GPSTimeStamp` (UTC) and `GPSHPositioningError` (horizontal error, which maps onto Imprecise Points). Covers Apple Photos exports, Synology or Nextcloud shares and camera SD cards. *Kind:* Sporadic. *Verdict:* **Easy**; volume (upload size) is the main issue. Source: [ExifTool GPS tags](https://exiftool.org/TagNames/GPS.html).

## 6. Data-portability / GDPR exports (one-off file Imports)

**69. Facebook.** "Export your information" in HTML or JSON, available for 4 days. Whether there's a location-history category, or check-in coordinates, is **unverified**. Source: [Export your Facebook information](https://www.facebook.com/help/212802592074644).

**70. Instagram.** JSON download of photos, comments and profile. Post locations are tagged places; coordinates in the export are **unverified**. Source: [Information available to download](https://help.instagram.com/6947552812036899).

**71. Snapchat.** "My Data" offers a Location category, and the privacy policy says you can see retained location by downloading your data. The file contents are **unverified**. Sources: [Download my data](https://help.snapchat.com/hc/en-us/articles/7012305371156-How-do-I-download-my-data-from-Snapchat), [Privacy policy](https://values.snap.com/privacy/privacy-policy).

**72. X / Twitter.** Precise (lat/lon) tagging of tweets was removed in June 2019; older tweets kept their coordinates. That rests on press reports quoting @TwitterSupport, e.g. [TechCrunch](https://techcrunch.com/2019/06/18/twitter-will-remove-location-tagging-in-tweets-citing-lack-of-use). Whether the archive includes them is **unverified**. *Kind:* Sporadic, mostly before 2019. *Verdict:* **Moderate**, low yield.

**73. Uber (rider).** The data download's trips summary has "times and locations at which a trip was requested, started, and ended". Coordinates or addresses: **unverified**. *Kind:* Sporadic (trip ends). Source: [What's in your data download?](https://help.uber.com/riders/article/whats-in-your-data-download?nodeId=3d476006-87a4-4404-ac1e-216825414e05).

**74. Airbnb / Booking.com.** Not checked; likely addresses and dates, which would need address geocoding that Terra Cognita doesn't do offline. **unverified**.

**75. Telecom and public-transport-card records.** These vary by country and operator. **unverified**. Spotify was not checked and isn't expected to hold location.

## Quick wins

Best fit for a self-hosted, privacy-first app, ranked by value over effort:

1. **GPX file Source (#59).** One parser opens up Arc, GPSLogger, PhoneTrack, μlogger, OSM traces and per-activity exports from Strava, Garmin and komoot.
2. **Google Maps Timeline export on iOS (#1).** The main iPhone gap. Google documents it, and it probably shares a parser with the existing Android Timeline Source.
3. **Legacy Google Takeout Location History (#66).** Years of history from before on-device Timeline for anyone who kept old Takeouts.
4. **OwnTracks (#7 push, #10 Recorder pull).** Open source, on both iOS and Android, with documented JSON that includes accuracy. The Recorder gives full backfill, like the Immich link.
5. **Traccar (#11).** A documented OpenAPI with historical `/positions`, `accuracy` and API keys.
6. **Dawarich (#12).** One link brings in whatever the user already funnels into it (OwnTracks, Overland, Strava, Google).
7. **PhotoPrism (#20).** A second photo library link like Immich; results already carry `Lat`, `Lng`, `TakenAt` and `TimeZone`.
8. **Photo folder EXIF and Takeout/Ente sidecars (#68, #67, #24).** Covers Apple Photos, Google Photos (whose API is closed) and Ente (E2EE) without any cloud API.

Close runners-up: **Overland (#6)**, which is easy but needs the new Push Connector style; the **FIT parser (#62)** for the Garmin export (#36); and the **Garmin Personal API (#35)**.

## Dead ends

- **Google Photos API (#27):** read scopes removed on 31 Mar 2025; the Picker has no location field and strips location from downloads.
- **Google cloud Timeline (#28) and Data Portability API (#29):** Timeline is on-device with encrypted backups; the portability schema has no Timeline.
- **Google Fit (#30):** no new sign-ups since May 2024; being retired during 2027.
- **Fitbit Web API (#31):** turned off on 2 Nov 2026 (HTTP 410). Its successor needs Google OAuth and possibly verification.
- **Apple Significant Locations, Visited Places, Find My (#4, #5):** end-to-end encrypted, no export, no API.
- **Life360 (#48):** no public API.
- **Suunto (#38):** explicitly no personal-use API access. COROS and Wahoo are partner-gated.
- **App in the Air (#54):** shut down in 2024.
- **aprs.fi (#58):** archiving and background polling are forbidden by the terms.
- **OpenSky (#56):** research-only terms, and you'd need the aircraft ID.
- **New precise geotags on X/Twitter (#72):** gone since 2019.

## Notable recent changes

- **Strava** now requires a paid subscription for Standard-tier API developers (new developers from 1 June 2026, existing ones from 30 June 2026). The free bulk export stays.
- **Fitbit Web API** was switched off on 2 Nov 2026; the Google Health API replaces it.
- **Google Photos Picker** downloads strip location metadata, so even user-picked photos give no Points.
- **Garmin** offers a self-service **Personal API** key for one's own data, alongside its business program. When it launched was not found.
- **Home Assistant** keeps only 10 days of history by default, so pulling it gives little backfill.
- **Polar AccessLink** only serves exercises from the last 30 days, uploaded after the user linked.

## Sources

Apple
- https://support.apple.com/guide/iphone/share-your-health-data-iph5ede58c3d/ios
- https://developer.apple.com/documentation/healthkit/hkworkoutroute
- https://developer.apple.com/documentation/healthkit/reading-route-data
- https://support.apple.com/guide/photos/export-photos-videos-slideshows-and-memories-pht6e157c5f/mac
- https://support.apple.com/en-us/102208
- https://www.apple.com/legal/privacy/data/en/location-services/
- https://www.apple.com/legal/privacy/data/en/apple-maps/
- https://support.apple.com/guide/personal-safety/keep-your-location-history-private-in-maps-ipsae6d4500b/web
- https://developer.apple.com/forums/thread/680536
- https://apps.apple.com/us/app/arc-timeline-trips-places/id1063151918
- https://github.com/RhetTbull/osxphotos

Google
- https://support.google.com/maps/answer/6258979?hl=en&co=GENIE.Platform%3DiOS
- https://support.google.com/maps/answer/14169818
- https://blog.google/products/maps/updates-to-location-history-and-new-controls-coming-soon-to-maps/
- https://support.google.com/accounts/answer/3024190
- https://developers.google.com/photos/support/updates
- https://developers.google.com/photos/picker/reference/rest/v1/mediaItems
- https://developers.google.com/photos/picker/guides/media-items
- https://developers.google.com/data-portability/schema-reference/maps
- https://developers.google.com/data-portability/user-guide/overview
- https://developer.android.com/health-and-fitness/health-connect/migration/fit/faq
- https://developers.google.com/health/about
- https://developers.google.com/health/release-notes
- https://developer.android.com/health-and-fitness/health-connect/features/exercise-routes
- https://developers.google.com/kml/documentation/kmlreference
- https://github.com/mholt/timeliner/wiki/Data-Source:-Google-Location-History (community)

Self-hosted trackers
- https://github.com/aaronpk/Overland-iOS
- https://overland.p3k.app/api
- https://owntracks.org/booklet/
- https://owntracks.org/booklet/tech/http/
- https://owntracks.org/booklet/tech/json/
- https://github.com/owntracks/recorder
- https://github.com/owntracks/recorder/blob/master/API.md
- https://github.com/traccar/traccar/blob/master/openapi.yaml
- https://github.com/Freika/dawarich
- https://github.com/Freika/dawarich/blob/master/swagger/v1/swagger.yaml
- https://dawarich.app/docs/api
- https://github.com/dedicatedcode/reitti
- https://github.com/julien-nc/phonetrack
- https://apps.nextcloud.com/apps/phonetrack
- https://gpslogger.app/
- https://github.com/bfabiszewski/ulogger-server
- https://contributors.home-assistant.io/core/internals/rest-api/
- https://companion.home-assistant.io/docs/core/location/
- https://www.home-assistant.io/integrations/recorder/
- https://github.com/Flomp/wanderer
- https://wanderer.to/develop/api/
- https://wanderer.to/use/integrations/
- https://github.com/teslamate-org/teslamate

Photo libraries
- https://docs.photoprism.app/developer-guide/api/
- https://github.com/photoprism/photoprism/blob/develop/internal/entity/search/photos_results.go
- https://github.com/LibrePhotos/librephotos
- https://memories.gallery/
- https://github.com/zeichensatz/SynologyPhotosAPI (community)
- https://ente.com/help/photos/faq/metadata-and-editing
- https://ente.com/architecture/
- https://github.com/Piwigo/Piwigo/wiki/Piwigo-Web-API
- https://lycheeorg.dev/docs/administration/api/
- https://lycheeorg.dev/docs/features/map/
- https://exiftool.org/TagNames/GPS.html

Cloud services
- https://developers.strava.com/docs/reference/
- https://developers.strava.com/docs/rate-limits/
- https://developers.strava.com/docs/webhooks/
- https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428
- https://www.strava.com/legal/api_policy
- https://support.strava.com/hc/en-us/articles/216918437-Exporting-your-Data-and-Bulk-Export
- https://developer.garmin.com/gc-developer-program/overview/
- https://developer.garmin.com/gc-developer-program/personal/personal-faq/
- https://support.garmin.com/en-US/?faq=W1TvTPW8JZ6LfJSfK512Q8
- https://developer.garmin.com/fit/overview/
- https://www.polar.com/accesslink-api/
- https://apizone.suunto.com/
- https://support.coros.com/hc/en-us/articles/53181766856724-Partner-API-Access
- https://support.coros.com/hc/en-us/articles/17085887816340-Submit-an-API-Application
- https://developers.wahooligan.com/cloud
- https://support.komoot.com/hc/en-us/articles/10331570510618-komoot-API
- https://ridewithgps.com/api
- https://docs.foursquare.com/developer/reference/get-user-checkins
- https://docs.foursquare.com/developer/reference/v2-authentication
- https://www.flickr.com/services/api/flickr.photos.search.html
- https://www.flickr.com/services/api/misc.api_keys.html
- https://www.dropboxforum.com/t5/Dropbox-API-Support-Feedback/include-media-info-quot-This-parameter-will-no-longer-have-an/m-p/386432
- https://learn.microsoft.com/en-us/graph/api/resources/driveitem
- https://learn.microsoft.com/en-us/graph/api/resources/geocoordinates
- https://ads.life360.com/developers
- https://support.polarsteps.com/hc/en-us/articles/24266264821138-How-can-I-export-a-copy-of-my-data
- https://www.mapillary.com/developer/api-documentation
- https://wiki.openstreetmap.org/wiki/API_v0.6
- https://tripit.github.io/api/doc/v1/
- https://flighty.com/help/importing-flights
- https://heise.de/-9957708 (press)
- https://openskynetwork.github.io/opensky-api/rest.html
- https://opensky-network.org/about/terms-of-use
- https://developer.tesla.com/docs/fleet-api/getting-started/what-is-fleet-api
- https://developer.tesla.com/docs/fleet-api/billing-and-limits
- https://aprs.fi/page/api

Formats and GDPR exports
- https://www.topografix.com/GPX/1/1/
- https://www.rfc-editor.org/rfc/rfc7946
- https://www.facebook.com/help/212802592074644
- https://help.instagram.com/6947552812036899
- https://help.snapchat.com/hc/en-us/articles/7012305371156-How-do-I-download-my-data-from-Snapchat
- https://values.snap.com/privacy/privacy-policy
- https://techcrunch.com/2019/06/18/twitter-will-remove-location-tagging-in-tweets-citing-lack-of-use (press)
- https://help.uber.com/riders/article/whats-in-your-data-download?nodeId=3d476006-87a4-4404-ac1e-216825414e05
