# Terra Cognita

The app (developed as `fow`): a personal world map where the Fog covers everything the user hasn't explored and clears around every place they've been.

## Language

### Location data

**Point**:
A geographic position recorded at a given moment (latitude, longitude, date and time), wherever it came from.
_Avoid_: Record, location, coordinate, sample

**Source**:
Where a set of Points comes from (for example, a Google Takeout export or a phone Timeline export).
_Avoid_: Provider, input

**Import**:
The act of bringing a Source's Points into the user's History. It is idempotent: importing the same thing twice, or overlapping exports, never duplicates Points.
_Avoid_: Upload, load, sync

**Invalid Entry**:
An entry of a Source's file that can't be understood (malformed, or of an unknown kind). It is skipped and counted in the Import's summary, without aborting the Import.
_Avoid_: Bad record, error, broken point

**Duplicate Point**:
A Point that matches an existing one in time (±1 s) and position (within ~20 m), whether from the same Source or another. Only one is stored, remembering all of its Sources.
_Avoid_: Repeated point, collision

**Imprecise Point**:
A Point whose estimated accuracy is worse than the configured threshold. It is kept in the History but clears no Fog and takes no part in Legs. A Point with no estimated accuracy is not one, nor is a Point that came precise at least once, however many Duplicate Points of it came imprecise. An Import's summary counts the Points read that are imprecise as the file gives them.
_Avoid_: Bad point, outlier, inaccurate point

**History**:
The complete set of the user's Points, with all their original metadata (time, Source, etc.), kept even though only the accumulated state is shown today.
_Avoid_: Timeline, dataset, log

### Exploration

**Fog**:
The layer that hides the parts of the map the user hasn't explored. It hides their detail (streets, places, names) but lets the silhouette of the land show through faintly (coastlines and country borders), so the user can tell where on the world they are looking. It never cuts a name: a Known Place's name, and a street's name where part of the street is explored, show whole above it; other names don't show.
_Avoid_: FOW, mask, overlay

**Sight Radius**:
The distance around a Point considered seen by the user; it approximates what a person can make out clearly in the distance (initially 100 m).
_Avoid_: Buffer, clearing radius

**Leg**:
The stretch between two consecutive Points in the History, approximated by the shortest line between them on the globe (a great-circle arc) regardless of how much time passed between them. It clears Fog along its whole line, not just at its ends.
_Avoid_: Segment, route, track

**Exploration Speed**:
The speed threshold (initially 300 km/h) above which a Leg is considered passed through without paying attention, as on a flight. A Leg between Points recorded at the same moment has no speed, so it is never above it.
_Avoid_: Max speed, flight threshold

**Transit Zone**:
What is cleared by Legs faster than the Exploration Speed (typically flights): it shows half-cleared (Fog at 50%). An area that is both explored and transited counts as explored.
_Avoid_: Semi-explored zone, seen zone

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
The on-screen size (initially 8 px) below which an Explored Zone or a Transit Zone stops shrinking as the map zooms out, so a brief visit stays noticeable at country or continent scale. No administrative regions are used: setting foot in a province doesn't clear all of it.
_Avoid_: Generalization, level of detail

### Journal

**Journal**:
The chronicle of where the user has been, drawn from the History: a list of Journal Entries, newest first.
_Avoid_: Log, timeline, trips, Imports list

**Journal Entry**:
A range of days and the cities, towns and villages the user's Points made Known Places on them (Transit Zone aside, and Points recorded in flight, between two Legs faster than the Exploration Speed). Consecutive days in the same place make one entry, even across days without Points; a day spent in several places, like a travel day, belongs to the entry of each of them. A day lasts one day at least, counted in the local time of where each Point was recorded. A day spent away from any town counts as near the closest one. Towns only passed through on a travel day, and in no neighbouring entry, are listed within that day's entries ("via") rather than getting entries of their own. A place keeps, in the Journal, the names it had when it first entered it: refreshing the Gazetteer never renames what the Journal already tells.
_Avoid_: Stay, visit, trip

### Settings

**Settings**:
The values the user can tune about how the History turns into the map: Sight Radius, Exploration Speed, the accuracy threshold of an Imprecise Point, Minimum Visible Size and the distances that make each kind of place a Known Place. Changing them never needs a new Import.
_Avoid_: Options, preferences, config

### Display

**Skin**:
One of the interchangeable looks of the whole map: the base map, the Fog and the appearance of the interface (colours, typefaces, ornaments). Every Skin shares the same interface structure: the same controls in the same places. The first and default one is the antique cartographer.
_Avoid_: Map Style, theme, map theme

**Thematic Name**:
The name a Skin gives a domain concept in the interface (the cartographer calls the Journal the "Bitácora"). A Skin may give it per language, for a regional variant (es-AR), a language (es) or as a default for any language; the interface uses the most specific the Skin has for the user's language, and the domain term in that language when the Skin has none.
_Avoid_: Label, alias, custom name

**Fog as of Date**:
The Fog computed only from Points recorded up to a given date; the current state is the Fog as of today.
_Avoid_: Snapshot, historical view
