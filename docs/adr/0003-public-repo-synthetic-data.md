# Public repo; real location data never reaches GitHub

The `fow` repo is public on GitHub, but the user's real History reveals where they live, where they work and their routine. This is a hard constraint: real data (Takeout exports, `Timeline.json`, the database) is never committed and is excluded by `.gitignore`. All tests and fixtures use deliberately generated synthetic data, never excerpts or "anonymized" versions of the real history, because a handful of Points is enough to re-identify a person.
