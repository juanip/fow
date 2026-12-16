# Build the app from scratch instead of using Dawarich

Dawarich exists: a self-hosted Google Timeline replacement that already imports Takeout and `Timeline.json`, receives live data (OwnTracks) and has a fog-of-war layer. We still decided to build everything from scratch, importers and storage included, because this is first and foremost a learning project and we want full control over the exploration logic (Sight Radius, Minimum Visible Size, Fog as of Date). This is not an oversight: if the goal ever becomes just the end result, reconsider.
