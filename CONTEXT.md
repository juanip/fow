# Terra Cognita

The app (developed as `fow`): a personal world map where the Fog covers everything the user hasn't explored and clears around every place they've been.

## Language

### Location data

**Point**:
A geographic position recorded at a given moment (latitude, longitude, date and time), wherever it came from.
_Avoid_: Record, location, coordinate, sample

**Source**:
Where a set of Points comes from (for example, a phone Timeline export or a photo library). Through the file Connector, each kind of file is a Source; through a linked service, each link is a Source of its own, known by its alias. Every Source is either a Continuous Source or a Sporadic Source: the phone Timeline and Live Exploration always are continuous ones, and a link's kind is chosen when linking it. Changing a link's kind redraws the map from the History, with nothing to import again.
_Avoid_: Provider, input

**Continuous Source**:
A Source whose Points are dense enough to assume the user moved from each one to the next, so they form Legs (for example, the phone Timeline, which always is one).
_Avoid_: Dense source, tracking source

**Sporadic Source**:
A Source whose Points are loose moments, like the photos of a photo library: they take no part in Legs, but join their neighbours in the History through Inferred Legs when close enough in time and speed.
_Avoid_: Sparse source, occasional source

**Connector**:
The means by which the app brings a Source's Points into the History: uploading a file or Live Exploration, both always available and never unlinked, or a service the user links by giving it what it needs to reach it (a photo library server, say). The same service can be linked several times, each link under an alias of the user's, and any link can be unlinked. Unlinking keeps its Points in the History.
_Avoid_: Integration, plugin, importer

**Live Exploration**:
The Connector by which the app itself records the user's Current Position as Points, every 10 seconds while it is in view, in Live Sessions, on any device the app is open on. It is one Source, on by default, and can be turned off and on again for every device at once. Each Point keeps the moment it was recorded, even when it reaches the History later (after a stretch without connection). Its Points enter the History directly, without an Import.
_Avoid_: Tracking, live mode, GPS logging

**Import**:
The act of bringing a Source's Points into the user's History through a Connector, all of them or only those within an Import Range. It is idempotent: importing the same thing twice, or overlapping exports, never duplicates Points.
_Avoid_: Upload, load, sync

**Import Range**:
The days an Import is limited to, both included, counted in the local time of where each Point was recorded: only the Points recorded on them are brought, whenever they reached the Source (a photo taken in 2015 and added to the library in 2026 is outside a 2025–2026 range). An Import has no range at all, and is complete, or one with both dates, which it remembers as dates, never as relative to the day it was done. Points outside it aren't counted in its summary, nor are Invalid Entries with no day to tell or with one outside it (an Invalid Entry's day is the one its file writes, having no reliable position to count it by).
_Avoid_: Filter, window, since-date

**Invalid Entry**:
An entry of a Source's file that can't be understood (malformed, or of an unknown kind). It is skipped and counted in the Import's summary, without aborting the Import.
_Avoid_: Bad record, error, broken point

**Duplicate Point**:
A Point that matches an existing one in time (±1 s) and position (within ~20 m), whether from the same Source or another. Only one is stored, remembering all of its Sources.
_Avoid_: Repeated point, collision

**Imprecise Point**:
A Point whose estimated accuracy is worse than the configured threshold. It is kept in the History but clears no Fog and takes no part in Legs. A Point with no estimated accuracy is not one, nor is a Point that came precise at least once, however many Duplicate Points of it came imprecise. An Import's summary counts the Points read that are imprecise as the file gives them.
_Avoid_: Bad point, outlier, inaccurate point

**Ignored Point**:
A Point the user has chosen not to count, whether it is wrong or they just don't want it there. It is kept in the History, so that importing it again brings nothing back (it is a Duplicate Point, and is counted as one), but everything else is as if it had never been recorded: it clears no Fog, takes no part in the Journal, and the Points around it join each other as if it weren't there. The whole Point is ignored, whichever Sources it came from or later repeat it. It is about that Point alone, never about its place: other Points there, from other days or yet to come, still count.
_Avoid_: Hidden Point (hiding is what the Fog does), deleted point, excluded point

**History**:
The complete set of the user's Points, with all their original metadata (time, Source, etc.), Imprecise and Ignored Points included, kept even though only the accumulated state is shown today.
_Avoid_: Timeline, dataset, log

**Live Session**:
A stretch of time in which the app recorded the user's Current Position without interruption: it starts when the app is in view with recording on and ends as soon as the app goes out of view, closes or stops recording. Its Points form Legs among themselves; the last Point of one and the first of the next form at most an Inferred Leg. A later Import of the phone Timeline over the same hours makes Legs through its own Points, as with any Continuous Source.
_Avoid_: Recording session, tracking session, trip

**Current Position**:
Where the user's device says the user is right now, while the app is open. It is not a Point: it is never part of the History unless something records it.
_Avoid_: Current location, my location, GPS position

**Heading**:
Which way the user faces at the Current Position: the device's compass where it has one, else the direction the device is moving in, else the last one known. Like the Current Position, it is never part of the History.
_Avoid_: Bearing (the map's own rotation), orientation, direction

### Exploration

**Fog**:
The layer that hides the parts of the map the user hasn't explored. It hides their detail (streets, places, names) but lets the silhouette of the land show through faintly (coastlines and country borders), so the user can tell where on the world they are looking. It never cuts a name: a Known Place's name, and a street's name where part of the street is explored, show whole above it; other names don't show.
_Avoid_: FOW, mask, overlay

**Sight Radius**:
The distance around a Point considered seen by the user; it approximates what a person can make out clearly in the distance (initially 100 m).
_Avoid_: Buffer, clearing radius

**Leg**:
The stretch between two consecutive Points of Continuous Sources in the History, approximated by the shortest line between them on the globe (a great-circle arc) regardless of how much time passed between them. Points of Sporadic Sources in between are skipped; a Point that came from several Sources counts if any of them is continuous. Two Points recorded by the app in different Live Sessions, and by no other Continuous Source, form no Leg, however close. It clears Fog along its whole line, not just at its ends.
_Avoid_: Segment, route, track

**Inferred Leg**:
The stretch between two consecutive Points of the History, at least one of them from no Continuous Source or the two recorded by the app in different Live Sessions and by no other Continuous Source, recorded at most the Inference Window apart and at most at the Inference Speed (initially 30 minutes and 30 km/h): the user most likely went from one to the other, though nothing recorded the way. Like a Leg, it is approximated by the shortest line between them and skips Imprecise Points. Unlike a Leg, a pair recorded at the same moment forms none: two photos apart in the same instant are a position gone astray, not a move. A pair farther apart in time or faster than that forms nothing either, not even a Transit Zone.
_Avoid_: Sporadic Leg, guessed path, bridge

**Exploration Speed**:
The speed threshold (initially 300 km/h) above which a Leg is considered passed through without paying attention, as on a flight. A Leg between Points recorded at the same moment has no speed: it counts as above it only when longer than 100 km (a flight its Source told as visits). That limit is fixed: it doesn't follow this Setting.
_Avoid_: Max speed, flight threshold

**Transit Zone**:
What is cleared by Legs faster than the Exploration Speed (typically flights): it shows faintly cleared (Fog at 70%). An area that is both explored and transited counts as explored; one both inferred and transited, as inferred.
_Avoid_: Semi-explored zone, seen zone

**Inferred Zone**:
What the Sight Radius of Inferred Legs clears beyond the Explored Zone: it shows half-cleared (Fog at 50%), less certain than explored and more than transited. Like the Transit Zone, it makes no place known.
_Avoid_: Presumed zone, guessed zone, probable zone

**Explored Zone**:
The union of the Sight Radii of the user's Points and Legs that are neither imprecise nor faster than the Exploration Speed. It counts even if the user only passed through without stopping.
_Avoid_: Visited place, cleared area, known zone

**Gazetteer**:
The list of named places the app knows offline: for each one its kind (city, town, village…), position, names per language and time zone. Naming places never sends Points anywhere.
_Avoid_: Geocoder, places database

**Known Place**:
A named place of the Gazetteer (a city, a town, a neighbourhood…) with some Explored Zone within a distance of its position; the distance grows with the kind of place, so entering a city makes it known but skirting it on a ring road doesn't. Its name shows whole above the Fog. The Transit Zone makes no place known: flying over a city isn't knowing it.
_Avoid_: Discovered place, visited city, unlocked place

**Minimum Visible Size**:
The on-screen size (initially 12 px) below which an Explored Zone, an Inferred Zone or a Transit Zone stops shrinking as the map zooms out, so a brief visit stays noticeable at country or continent scale. No administrative regions are used: setting foot in a province doesn't clear all of it.
_Avoid_: Generalization, level of detail

**Merge Distance**:
The on-screen distance (initially 12 px) below which zones of the same kind (explored, inferred or transit) show merged into one, the gap between them filled without growing their outer edge: far from the map, a trip's scattered spots read as one region; up close, only zones that almost touch merge. The full Merge Distance is bridged where the zones' edges run alongside each other; small round spots, whose edges curve away from each other, merge only across a narrower gap (about three quarters of it between two spots of the Minimum Visible Size).
_Avoid_: Generalization, clustering, smoothing

### Journal

**Journal**:
The chronicle of where the user has been, drawn from the History: a list of Journal Entries, newest first.
_Avoid_: Log, timeline, trips, Imports list

**Journal Entry**:
A range of days and the cities, towns and villages the user's Points made Known Places on them (Transit Zone aside, and Points recorded in flight, between two Legs faster than the Exploration Speed). Consecutive days in the same place make one entry, even across days without Points; a day spent in several places, like a travel day, belongs to the entry of each of them. A day lasts one day at least, counted in the local time of where each Point was recorded. A day spent away from any town counts as near the closest one. Towns only passed through on a travel day, and in no neighbouring entry, are listed within that day's entries ("via") rather than getting entries of their own. A place keeps, in the Journal, the names it had when it first entered it: refreshing the Gazetteer never renames what the Journal already tells.
_Avoid_: Stay, visit, trip

### Settings

**Settings**:
The values the user can tune about how the History turns into the map: Sight Radius, Exploration Speed, Inference Window and Inference Speed, Merge Distance, the accuracy threshold of an Imprecise Point, Minimum Visible Size and the distances that make each kind of place a Known Place. Changing them never needs a new Import.
_Avoid_: Options, preferences, config

**Pending Change**:
A value the user has changed in the Settings panel, whether one of the Settings or another value shown there (the Explorer's Name, the language, whether Live Exploration is on), and not yet applied. It has no effect until the user applies it, together with every other one, and is dropped if the panel is closed before that. A value put back as it was is no longer one.
_Avoid_: Draft, unsaved setting, dirty value

### Display

**Explorer's Name**:
The name a Skin may show beside the Current Position (the cartographer writes it on a ribbon). Empty by default, and then shown nowhere. It is not a Setting: it changes nothing of how the History turns into the map.
_Avoid_: Username, nickname, display name

**Following**:
The map keeping the Current Position at its centre as it moves. Only the user starts it, by tapping their marker on the map (never the opening, nor the compass); moving the map away from the Current Position (a drag, a Journal Entry) stops it, while zooming or turning the map keeps it. The Skin shows it (the cartographer's ribbon turns bold). While a Period is shown, the same goes for the Replay's marker, which takes the Current Position's place: it is never on as a Period is shown, nor once it is left, and it doesn't start Following the Current Position.
_Avoid_: Tracking, follow mode, locked view

**Skin**:
One of the interchangeable looks of the whole map: the base map, the Fog and the appearance of the interface (colours, typefaces, ornaments). Every Skin shares the same interface structure: the same controls in the same places. The first and default one is the antique cartographer. Each Skin also says how every one of its colours turns while a Period is shown, so that the whole map, marker and interface read as the past (the cartographer's is a faded sepia); leaving the Period brings back the colours as they were.
_Avoid_: Map Style, theme, map theme

**Thematic Name**:
The name a Skin gives a domain concept in the interface (the cartographer calls the Journal the "Bitácora"). A Skin may give it per language, for a regional variant (es-AR), a language (es) or as a default for any language; the interface uses the most specific the Skin has for the user's language, and the domain term in that language when the Skin has none.
_Avoid_: Label, alias, custom name

**Fog as of Date**:
The Fog computed only from Points recorded up to a given date; the current state is the Fog as of today.
_Avoid_: Snapshot, historical view

**Full Map**:
The map as the whole History clears it, not limited to a Period: what the app opens on, and what leaving a Period brings back. What a preview of ignoring Points shows, the map as it would be left without them, is not the Full Map: that is always as the History is now.
_Avoid_: Normal map, default view, current map

**Period**:
A range of days, both included, that the user limits the map to, counted in the local time of where each Point was recorded: the map shows only what the Points recorded on them clear, as if the rest of the History didn't exist, whether or not those places were explored before. A Leg or an Inferred Leg with an end outside it doesn't count, and only the places its own Points make known show their names. It changes neither the History nor the Journal. Unlike the Fog as of Date, it leaves out what came before its first day. It is chosen among the days that have Points (local days with at least one Point that counts, neither Imprecise nor Ignored), and the user can choose another while one is shown.
_Avoid_: Import Range (which limits what an Import brings), date filter, window

**Replay**:
The animation of how the Fog of a Period cleared: it starts with everything covered and clears it in the order the Points were recorded, following a marker of where the user was, which never stands still: the time the user stayed in one place (within 50 m) is skipped, the way on counting from the last Point there, and a stretch that took longer than walking it at 3 km/h counts as walked at that speed, while a flight takes as long as it took. Where nothing joins two Points, not even a Leg that skips Points and passes over both, the marker jumps. The clock shown tells the local time there, and jumps over what is skipped. Where the marker jumps it fades out where it was and in where it goes, so that it doesn't seem to have gone from one place to the other, and a short trail of footprints fades behind it as it walks, which a jump clears. The user can pause it, take it to any moment of the Period, which covers again what was cleared later (and hides the names of the places that became known later), and change its pace. A Known Place's name shows from the moment it becomes known: when the marker reaches the Point whose Sight Radius brings the place within reach, or goes along a Leg as far as it does, or, for a Leg that skips Points, gets to its end.
_Avoid_: Playback, animation, timelapse
