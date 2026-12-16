# Fog of War

A personal world map where the Fog covers everything the user hasn't explored and clears around every place they've been.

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
The layer that hides the parts of the map the user hasn't explored.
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

**Minimum Visible Size**:
The on-screen size (initially 8 px) below which an Explored Zone or a Transit Zone stops shrinking as the map zooms out, so a brief visit stays noticeable at country or continent scale. No administrative regions are used: setting foot in a province doesn't clear all of it.
_Avoid_: Generalization, level of detail

### Settings

**Settings**:
The values the user can tune about how the History turns into the map: Sight Radius, Exploration Speed, the accuracy threshold of an Imprecise Point and Minimum Visible Size. Changing them never needs a new Import.
_Avoid_: Options, preferences, config

### Display

**Map Style**:
One of the interchangeable looks of the base map and the Fog (streets, game-like, satellite).
_Avoid_: Theme, skin, view

**Fog as of Date**:
The Fog computed only from Points recorded up to a given date; the current state is the Fog as of today.
_Avoid_: Snapshot, historical view
