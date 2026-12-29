# A fixed limit for Legs between Points recorded at the same moment

A Leg between two Points recorded at the same moment has no time in it, so it has no speed. Such Legs were never above the Exploration Speed, so that a Source's seam between two visits (the end of one and the start of the next, a little apart) left no short stretch of Transit Zone where nobody flew. But a Source can also tell a flight as two visits, one ending and the next starting at the same moment thousands of kilometers away, and that flight then showed as Explored Zone across half the world (#62).

So such a Leg is fast, and clears Transit Zone, when it is longer than a fixed 100 km; up to that, it stays explored. The limit is a constant, not a Setting, and doesn't follow the Exploration Speed. It comes from the user's own History, measured in aggregate only (ADR 0003): the few pairs recorded at the same moment and more than a few kilometers apart were either thousands of kilometers apart, the flights, or a few tens of kilometers apart, jumps that look like real trips on the ground. Any limit between those two groups corrects the flights; 100 km leaves the second group explored, with room to spare.

## Considered Options

- **A distance that follows the Exploration Speed**, taking such a Leg as lasting some minimum time: with one minute, 5 km at the initial 300 km/h. It moves with the Setting, but it would also turn the jumps of a few tens of kilometers into Transit Zone.
- **A short fixed distance**, such as 5 km: the same objection, without following the Setting.
- **Ignoring the Points of the flight** (ADR 0009): it doesn't help, since both ends are real places the user was at.
