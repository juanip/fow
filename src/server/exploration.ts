import type pg from "pg";
import type { Settings } from "./settings.ts";
import { cellX, cellY } from "./cell-grid.ts";
import { refreshZoneOverview } from "./zone-overview.ts";

/** Raise it whenever the same History gives different zones, so that the stored ones are recomputed. */
const EXPLORATION_VERSION = 7;
// Arbitrary key so that concurrent recomputations run one after the other, each seeing the previous one's Points.
const RECOMPUTE_LOCK = 4_242_002;

/**
 * How long the pieces of a Leg are. Each piece is buffered in a projection fitted to it, where its straight line
 * stays within centimeters of the great-circle arc and the Sight Radius keeps its width; a long Leg buffered whole
 * would be projected onto a world map, which bends its arc and stretches its width.
 */
export const LEG_PIECE_METERS = 10_000;

/**
 * How much longer than this a Leg between Points recorded at the same moment must be to be fast. Such a Leg has no
 * speed: a short one is a Source's seam between two visits, a long one a flight it told as visits. See ADR 0010.
 */
const SAME_MOMENT_FAST_LEG_METERS = 100_000;

/**
 * How many pieces of Legs are added to the zones at a time: those of a few weeks of an ordinary History. The first
 * time, only a few days of them, so that the next ones find most of their places already cleared.
 */
const PIECES_AT_A_TIME = 20_000;
const PIECES_THE_FIRST_TIME = 1_000;
/** How many pieces that follow one another are buffered at once, as a line. */
const PIECES_IN_A_LINE = 16;
/**
 * Fewer meters than a degree of latitude spans anywhere on the globe, and than a degree of longitude spans on the
 * equator: a degree of longitude spans this times the cosine of the latitude, or more.
 */
export const MIN_METERS_PER_DEGREE = 110_000;

/**
 * Waits for the right to change the stored zones, and holds it until the transaction ends: whatever changes them, or
 * what they derive from, runs one after the other, each seeing what the previous one committed.
 */
export async function lockExploration(client: pg.ClientBase): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [RECOMPUTE_LOCK]);
}

/** Whether a Point (a SQL alias of a `point` row) is no Ignored Point, as a SQL condition. */
export function notIgnored(point: string): string {
  return `NOT ${point}.ignored`;
}

/**
 * Whether a Point (a SQL alias of a `point` row) counts on the map, as a SQL condition: it is neither an Imprecise
 * Point, by the accuracy threshold `threshold` (the SQL of a number), nor an Ignored Point. Only Points that count take
 * part in Legs and Inferred Legs, clear Fog and are told in the Journal.
 */
export function countsOnTheMap(point: string, threshold: string): string {
  return `(${point}.best_accuracy_m <= ${threshold} AND ${notIgnored(point)})`;
}

/** What the stored zones depend on besides the History, in the order of the `exploration` table's columns. */
function computedWith(settings: Settings): number[] {
  return [
    EXPLORATION_VERSION,
    settings.sightRadiusMeters,
    settings.explorationSpeedKmh,
    settings.accuracyThresholdMeters,
    settings.inferenceWindowMinutes,
    settings.inferenceSpeedKmh,
  ];
}

/**
 * Recomputes the stored zones if an older version of Exploration, or other Settings, computed them, and tells whether
 * it did. Run it inside a transaction.
 */
export async function recomputeOutdatedZones(client: pg.ClientBase, settings: Settings): Promise<boolean> {
  await lockExploration(client);
  const { rowCount } = await client.query(
    `SELECT FROM exploration
      WHERE version >= $1 AND sight_radius_m = $2 AND exploration_speed_kmh = $3 AND accuracy_threshold_m = $4
        AND inference_window_min = $5 AND inference_speed_kmh = $6`,
    computedWith(settings),
  );
  if (rowCount !== 0) return false;
  await recomputeZones(client, settings);
  return true;
}

/**
 * Recomputes the stored Legs and Inferred Legs, and the Explored, Inferred and Transit Zones, from the whole History.
 * Run it inside a transaction. With `keepPreviousZones`, the zones it adds are kept in `previous_zone` as none, unless
 * kept there already (see `updateZones`), which must have made the table.
 */
export async function recomputeZones(
  client: pg.ClientBase,
  settings: Settings,
  { keepPreviousZones = false, refreshOverview = true }: ZoneUpdate = {},
): Promise<void> {
  await lockExploration(client);
  await client.query("DELETE FROM exploration");
  await client.query(
    `INSERT INTO exploration
       (version, sight_radius_m, exploration_speed_kmh, accuracy_threshold_m, inference_window_min, inference_speed_kmh)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    computedWith(settings),
  );
  await client.query("DELETE FROM zone");
  await client.query("DELETE FROM leg");
  await client.query(
    insertLegPieces(consecutiveForLegs(`(SELECT * FROM point WHERE ${countsOnTheMap("point", "$1")})`)),
    legParameters(settings),
  );
  await client.query(
    insertInferredLegPieces(consecutiveForInferredLegs(`(SELECT * FROM point WHERE ${countsOnTheMap("point", "$1")})`)),
    inferredLegParameters(settings),
  );
  await client.query("CREATE TEMP TABLE fed (id bigint PRIMARY KEY) ON COMMIT DROP");
  await client.query("INSERT INTO fed SELECT id FROM leg");
  await addToZones(client, settings, { keepPreviousZones });
  if (refreshOverview) await refreshZoneOverview(client);
}

/** How `updateZones` may be asked to work. */
export interface ZoneUpdate {
  /**
   * Whether to keep, in the temporary table `previous_zone`, each zone it changes as it was before: its cell, its kind,
   * and its geometry, none for a zone it adds. The table lasts until the transaction ends.
   */
  keepPreviousZones?: boolean;
  /**
   * Whether to bring the overview of the zones up to date with the zones changed: yes, unless the transaction is to be
   * rolled back, as a preview's is. Left as it was, the overview is outdated for the cells whose zones changed, and the
   * Fog Query brings it up to date before reading it.
   */
  refreshOverview?: boolean;
}

/**
 * Brings the stored Legs, Inferred Legs and zones up to date with the Points added to the History, made precise, made
 * to take part in Legs or not, or ignored, since they were computed: only the cells those Points change are touched.
 * The result is the same as `recomputeZones`'s. Run it inside a transaction.
 */
export async function updateZones(
  client: pg.ClientBase,
  settings: Settings,
  { keepPreviousZones = false, refreshOverview = true }: ZoneUpdate = {},
): Promise<void> {
  await lockExploration(client);
  if (keepPreviousZones) {
    await client.query(
      `CREATE TEMP TABLE previous_zone (
         cell_x integer, cell_y integer, kind text, geom geometry, PRIMARY KEY (cell_x, cell_y, kind)
       ) ON COMMIT DROP`,
    );
  }
  // With no Legs yet, the whole History is new: deriving all of its Legs at once is faster.
  const { rowCount } = await client.query("SELECT FROM leg LIMIT 1");
  if (rowCount === 0) {
    if (keepPreviousZones) {
      await client.query("INSERT INTO previous_zone SELECT cell_x, cell_y, kind, geom FROM zone ON CONFLICT DO NOTHING");
    }
    await recomputeZones(client, settings, { keepPreviousZones, refreshOverview });
    return;
  }
  // A Point that counts and brings no piece is new, or was imprecise until now; one whose pieces were derived while it
  // took part in Legs or not, or in another Live Session, has since changed; one that brings pieces but no longer
  // counts has been ignored. Its own pieces are derived anew, and none for a Point that no longer counts. If it takes
  // part in Legs, or did, so is the Leg leaving it, which takes the place of the Leg that arrived at the next
  // continuous Point that counts.
  await client.query(
    `CREATE TEMP TABLE changed ON COMMIT DROP AS
     SELECT id, recorded_at,
            (${countsOnTheMap("point", "$1")} AND continuous)
            OR EXISTS (SELECT FROM leg WHERE leg.point_id = point.id AND leg.point_continuous) AS in_legs_now_or_before
       FROM point
      WHERE CASE WHEN ${countsOnTheMap("point", "$1")}
                 THEN NOT EXISTS (SELECT FROM leg
                                   WHERE leg.point_id = point.id
                                     AND leg.point_continuous = point.continuous
                                     AND leg.point_live_session IS NOT DISTINCT FROM point.live_session)
                 ELSE EXISTS (SELECT FROM leg WHERE leg.point_id = point.id)
            END`,
    [settings.accuracyThresholdMeters],
  );
  await client.query(
    `CREATE TEMP TABLE relegged ON COMMIT DROP AS
     SELECT id FROM changed
      UNION
     SELECT next.id
       FROM changed,
            LATERAL (SELECT id FROM point AS later
                      WHERE ${countsOnTheMap("later", "$1")}
                        AND later.continuous
                        AND (later.recorded_at, later.id) > (changed.recorded_at, changed.id)
                      ORDER BY later.recorded_at, later.id
                      LIMIT 1) AS next
      WHERE changed.in_legs_now_or_before`,
    [settings.accuracyThresholdMeters],
  );
  // Inferred Legs join Points of any kind that count: whatever the Point, the Inferred Leg arriving at it is derived
  // anew, and so is the one leaving it, which takes the place of the Inferred Leg that arrived at the next Point that
  // counts.
  await client.query(
    `CREATE TEMP TABLE reinferred ON COMMIT DROP AS
     SELECT id FROM changed
      UNION
     SELECT next.id
       FROM changed,
            LATERAL (SELECT id FROM point AS later
                      WHERE ${countsOnTheMap("later", "$1")}
                        AND (later.recorded_at, later.id) > (changed.recorded_at, changed.id)
                      ORDER BY later.recorded_at, later.id
                      LIMIT 1) AS next`,
    [settings.accuracyThresholdMeters],
  );
  // The cells of the pieces taken away lose what those pieces cleared: they are made again from all of theirs.
  await client.query(
    "CREATE TEMP TABLE remade_cell (cell_x integer, cell_y integer, PRIMARY KEY (cell_x, cell_y)) ON COMMIT DROP",
  );
  for (const [rederived, ofKind] of [
    ["relegged", "leg.kind <> 'inferred'"],
    ["reinferred", "leg.kind = 'inferred'"],
  ] as const) {
    await client.query(
      `WITH removed AS (
         DELETE FROM leg USING ${rederived} WHERE leg.point_id = ${rederived}.id AND ${ofKind} RETURNING cell_x, cell_y
       )
       INSERT INTO remade_cell SELECT DISTINCT cell_x, cell_y FROM removed
       ON CONFLICT DO NOTHING`,
    );
  }
  await client.query("CREATE TEMP TABLE fed (id bigint PRIMARY KEY) ON COMMIT DROP");
  await client.query(
    `WITH added AS (
       ${insertLegPieces(
         `SELECT point.id, point.geom, point.recorded_at, point.continuous, point.live_session,
                 before.geom AS previous, before.recorded_at AS previous_at,
                 before.live_session AS previous_live_session
            FROM relegged
            JOIN point USING (id)
            LEFT JOIN LATERAL (SELECT geom, recorded_at, live_session FROM point AS earlier
                                WHERE ${countsOnTheMap("earlier", "$1")}
                                  AND earlier.continuous
                                  AND (earlier.recorded_at, earlier.id) < (point.recorded_at, point.id)
                                ORDER BY earlier.recorded_at DESC, earlier.id DESC
                                LIMIT 1) AS before ON point.continuous
           WHERE ${countsOnTheMap("point", "$1")}`,
       )}
       RETURNING id
     )
     INSERT INTO fed SELECT id FROM added`,
    legParameters(settings),
  );
  await client.query(
    `WITH added AS (
       ${insertInferredLegPieces(
         `SELECT point.id, point.geom, point.recorded_at, point.continuous, point.live_session,
                 before.geom AS previous, before.recorded_at AS previous_at, before.continuous AS previous_continuous,
                 before.live_session AS previous_live_session
            FROM reinferred
            JOIN point USING (id)
            LEFT JOIN LATERAL (SELECT geom, recorded_at, continuous, live_session FROM point AS earlier
                                WHERE ${countsOnTheMap("earlier", "$1")}
                                  AND (earlier.recorded_at, earlier.id) < (point.recorded_at, point.id)
                                ORDER BY earlier.recorded_at DESC, earlier.id DESC
                                LIMIT 1) AS before ON true
           WHERE ${countsOnTheMap("point", "$1")}`,
       )}
       RETURNING id
     )
     INSERT INTO fed SELECT id FROM added`,
    inferredLegParameters(settings),
  );
  if (keepPreviousZones) {
    await client.query(
      `INSERT INTO previous_zone
       SELECT zone.cell_x, zone.cell_y, zone.kind, zone.geom FROM zone JOIN remade_cell USING (cell_x, cell_y)
       ON CONFLICT DO NOTHING`,
    );
  }
  await client.query(
    "DELETE FROM zone USING remade_cell WHERE (zone.cell_x, zone.cell_y) = (remade_cell.cell_x, remade_cell.cell_y)",
  );
  await client.query(
    `INSERT INTO fed
     SELECT id FROM leg JOIN remade_cell USING (cell_x, cell_y)
     ON CONFLICT DO NOTHING`,
  );
  await addToZones(client, settings, { keepPreviousZones });
  if (refreshOverview) await refreshZoneOverview(client);
  await client.query("DROP TABLE changed, relegged, reinferred, remade_cell");
}

/** The parameters of `insertLegPieces`'s statement: the accuracy threshold, the Exploration Speed and a piece's length. */
function legParameters(settings: Settings): number[] {
  return [settings.accuracyThresholdMeters, settings.explorationSpeedKmh, LEG_PIECE_METERS];
}

/**
 * The parameters of `insertInferredLegPieces`'s statement: the accuracy threshold, the Inference Window, the Inference
 * Speed and a piece's length.
 */
function inferredLegParameters(settings: Settings): number[] {
  return [
    settings.accuracyThresholdMeters,
    settings.inferenceWindowMinutes,
    settings.inferenceSpeedKmh,
    LEG_PIECE_METERS,
  ];
}

/**
 * Whether the Point and the one before it (in a statement with `live_session` and `previous_live_session`) were
 * recorded by no Continuous Source but Live Exploration, in different Live Sessions.
 */
const IN_DIFFERENT_LIVE_SESSIONS = "coalesce(live_session <> previous_live_session, false)";

/**
 * The Points of `points` (a table or a subquery with the columns of the `point` table, of Points that count) in the
 * order of the History, as the Legs arriving at them are derived from: each with whether it is continuous, its Live
 * Session and, if it is continuous, the continuous Point before it among them, if any (its id, position, moment and
 * Live Session). Points of Sporadic Sources in between are skipped. As a SQL query.
 */
export function consecutiveForLegs(points: string): string {
  return `SELECT id, geom, recorded_at, continuous, live_session,
              CASE WHEN continuous THEN lag(id) OVER history END AS previous_id,
              CASE WHEN continuous THEN lag(geom) OVER history END AS previous,
              CASE WHEN continuous THEN lag(recorded_at) OVER history END AS previous_at,
              CASE WHEN continuous THEN lag(live_session) OVER history END AS previous_live_session
         FROM ${points} AS point
       WINDOW history AS (PARTITION BY continuous ORDER BY recorded_at, id)`;
}

/**
 * The Points of `points` (as for `consecutiveForLegs`) in the order of the History, as the Inferred Legs arriving at them
 * are derived from: each with whether it is continuous, its Live Session, and the Point of any kind before it among them,
 * if any (its id, position, moment, whether it is continuous and its Live Session). As a SQL query.
 */
export function consecutiveForInferredLegs(points: string): string {
  return `SELECT id, geom, recorded_at, continuous, live_session,
              lag(id) OVER history AS previous_id,
              lag(geom) OVER history AS previous,
              lag(recorded_at) OVER history AS previous_at,
              lag(continuous) OVER history AS previous_continuous,
              lag(live_session) OVER history AS previous_live_session
         FROM ${points} AS point
       WINDOW history AS (ORDER BY recorded_at, id)`;
}

/**
 * The Legs arriving at the Points `consecutive` gives (each with whether it is continuous, its Live Session and, if it
 * is continuous, the continuous Point that counts before it, if any: its position as `previous`, its moment as
 * `previous_at` and its Live Session as `previous_live_session`), as a SQL query of every column of `consecutive` plus
 * `has_leg`, whether a Leg arrives at the Point, and `fast`, whether that Leg is faster than the Exploration Speed
 * (`explorationSpeedKmh`, the SQL of a number). These are Exploration's rules for joining Points, whichever Points they
 * are given: the whole History's, or a Period's alone.
 *
 * Only Points of Continuous Sources take part in Legs: a Point of Sporadic Sources alone clears its own Sight Radius,
 * and the Legs between continuous Points skip it. Each continuous Point brings the Leg from the one before it, if any:
 * there is none when both lie in the same place, when they lie at opposite ends of the globe, where no single
 * shortest line joins them, or when both were recorded by no Continuous Source but Live Exploration, in different
 * Live Sessions (an Inferred Leg may join those). A Leg is fast when covering its great-circle distance in the time
 * between its ends takes more than the Exploration Speed; with no time between them it has no speed, and is fast only
 * when longer than `SAME_MOMENT_FAST_LEG_METERS`.
 */
export function legsArriving(consecutive: string, explorationSpeedKmh: string): string {
  return `WITH consecutive AS (
       ${consecutive}
     ), joined AS (
       SELECT *,
              previous IS NOT NULL AND ${joinable("previous", "geom")} AND NOT ${IN_DIFFERENT_LIVE_SESSIONS} AS has_leg
         FROM consecutive
     )
     SELECT *,
            has_leg
            AND ST_Distance(previous::geography, geom::geography)
                > CASE WHEN recorded_at = previous_at THEN ${String(SAME_MOMENT_FAST_LEG_METERS)}::float8
                       ELSE ${explorationSpeedKmh}::float8 / 3.6 * extract(epoch FROM recorded_at - previous_at)
                  END AS fast
       FROM joined`;
}

/**
 * The statement that stores the pieces of the Legs arriving at the Points `consecutive` gives (as `legsArriving` takes
 * them), in the order they were recorded. Its parameters are the accuracy threshold, the Exploration Speed and the
 * length of a piece.
 *
 * A slow Leg's buffer is Explored Zone and, rounded at its ends, covers the Sight Radius around both. A fast one's is
 * transited, so a Point no slow Leg arrives at clears its own Sight Radius. Legs are cut into pieces along the
 * great-circle arc (segmentizing as geography).
 */
function insertLegPieces(consecutive: string): string {
  return `INSERT INTO leg (point_id, point_continuous, point_live_session, kind, cell_x, cell_y, geom)
     WITH leg AS (
       ${legsArriving(consecutive, "$2")}
     ), piece AS (
       SELECT id, continuous, live_session, recorded_at, 0 AS piece_index, 'explored' AS kind, geom, geom AS start
         FROM leg
        WHERE NOT has_leg OR fast
       UNION ALL
       SELECT leg.id, leg.continuous, leg.live_session, leg.recorded_at, leg_piece.path[1],
              CASE WHEN leg.fast THEN 'transit' ELSE 'explored' END, leg_piece.geom, ST_StartPoint(leg_piece.geom)
         FROM leg,
              ST_DumpSegments(ST_Segmentize(ST_MakeLine(leg.previous, leg.geom)::geography, $3)::geometry)
                AS leg_piece
        WHERE leg.has_leg
     )
     SELECT id, continuous, live_session, kind, ${cellX("ST_X(start)")}, ${cellY("ST_Y(start)")}, geom
       FROM piece
      ORDER BY recorded_at, id, piece_index`;
}

/**
 * Whether two positions (SQL expressions) are joined by a single shortest line on the globe: they are not the same,
 * nor at opposite ends of the globe.
 */
function joinable(from: string, to: string): string {
  return `NOT ST_Equals(${from}, ${to})
          AND NOT (ST_Y(${from}) = -ST_Y(${to})
                   AND (abs(ST_Y(${to})) = 90 OR abs(ST_X(${from}) - ST_X(${to})) = 180))`;
}

/**
 * The Inferred Legs arriving at the Points that count `consecutive` gives (each with the Point of any kind that counts
 * before it in the History, if any, as `previous`, `previous_at`, `previous_continuous` and `previous_live_session`, and
 * whether it is continuous, and its Live Session), as a SQL query of the rows of `consecutive` an Inferred Leg arrives
 * at. `windowMinutes` and `speedKmh` are the SQL of the Inference Window and the Inference Speed. These are
 * Exploration's rules for inferring Legs, whichever Points they are given: the whole History's, or a Period's alone.
 *
 * Consecutive Points of the History that count, whatever their Sources, are joined by an Inferred Leg when at least one
 * of them is not continuous or both were recorded by no Continuous Source but Live Exploration, in different Live
 * Sessions (any other two continuous ones are joined by their Leg), when the time between them is more than none and
 * at most the Inference Window, and when covering their great-circle distance in that time takes at most the
 * Inference Speed. Like Legs, two Points with no single shortest line between them form none.
 */
export function inferredLegsArriving(consecutive: string, windowMinutes: string, speedKmh: string): string {
  return `WITH consecutive AS (
       ${consecutive}
     )
     SELECT *
       FROM consecutive
      WHERE previous IS NOT NULL
        AND (NOT (continuous AND previous_continuous) OR ${IN_DIFFERENT_LIVE_SESSIONS})
        AND recorded_at > previous_at
        AND extract(epoch FROM recorded_at - previous_at) <= ${windowMinutes}::float8 * 60
        AND ${joinable("previous", "geom")}
        AND ST_Distance(previous::geography, geom::geography)
            <= ${speedKmh}::float8 / 3.6 * extract(epoch FROM recorded_at - previous_at)`;
}

/**
 * The statement that stores the pieces of the Inferred Legs arriving at the Points that count `consecutive` gives (as
 * `inferredLegsArriving` takes them), in the order they were recorded. Its parameters are the accuracy threshold, the
 * Inference Window in minutes, the Inference Speed and the length of a piece. An Inferred Leg's pieces are cut like a
 * Leg's, and stored with the Point it arrives at.
 */
function insertInferredLegPieces(consecutive: string): string {
  return `INSERT INTO leg (point_id, point_continuous, point_live_session, kind, cell_x, cell_y, geom)
     WITH inferred AS (
       ${inferredLegsArriving(consecutive, "$2", "$3")}
     )
     SELECT inferred.id, inferred.continuous, inferred.live_session, 'inferred',
            ${cellX("ST_X(ST_StartPoint(piece.geom))")}, ${cellY("ST_Y(ST_StartPoint(piece.geom))")}, piece.geom
       FROM inferred,
            ST_DumpSegments(ST_Segmentize(ST_MakeLine(inferred.previous, inferred.geom)::geography, $4)::geometry)
              AS piece
      ORDER BY inferred.recorded_at, inferred.id, piece.path[1]`;
}

/**
 * Adds to the zones of their cells what the pieces of Legs in the `fed` table clear, a few weeks of them at a time, in
 * the order they were recorded, and drops the table.
 *
 * Each piece's buffer is its Sight Radius, measured on the globe (buffering as geography). A buffer that crosses the
 * antimeridian comes back with vertices near both -180 and 180, which as planar geometry spans the world, so it is
 * split in two. A cell's zone of each kind is the union of the buffers of its pieces of that kind.
 *
 * Most pieces are where earlier ones already were (at home, on the way to work), and adding them changes nothing. So
 * a piece whose cell's zone so far already covers the box around it, as far as the Sight Radius reaches in any
 * direction, is not buffered at all: a piece of Legs, by the Explored Zone; one of Inferred Legs, by the Explored Zone
 * or the Inferred Zone, since the Inferred Zone shows only beyond the Explored Zone. The box is measured in degrees
 * with fewer meters to a degree than anywhere on the globe, and a margin for the projection each buffer is measured
 * in, so it always holds the buffer.
 *
 * Whether a piece of Inferred Legs is skipped depends on what of the Explored Zone was there when it was added, so
 * Imports in another order may leave more of the Inferred Zone under the Explored Zone. That part never shows; merging
 * zones closer than the Merge Distance before the Explored Zone is taken out can let it show, by well under a pixel.
 *
 * With `keepPreviousZones`, the first time it changes a zone it keeps it as it was in `previous_zone` (see
 * `updateZones`), unless kept there already.
 */
async function addToZones(
  client: pg.ClientBase,
  settings: Settings,
  { keepPreviousZones = false }: ZoneUpdate = {},
): Promise<void> {
  // How many degrees of latitude, or of longitude on the equator, the Sight Radius reaches at most.
  const reach = (settings.sightRadiusMeters * 1.02 + 1) / MIN_METERS_PER_DEGREE;
  let after = "0";
  for (let pieces = PIECES_THE_FIRST_TIME; ; pieces = Math.min(2 * pieces, PIECES_AT_A_TIME)) {
    const { rows } = await client.query<{ last: string | null }>(
      `WITH chunk AS MATERIALIZED (
         SELECT leg.id, leg.kind, leg.cell_x, leg.cell_y, leg.geom
           FROM (SELECT id FROM fed WHERE id > $1 ORDER BY id LIMIT $2) AS next
           JOIN leg USING (id)
       ), cell AS (
         SELECT DISTINCT cell_x, cell_y FROM chunk
       ), cleared AS MATERIALIZED (
         SELECT zone.cell_x, zone.cell_y, zone.kind, zone.geom
           FROM zone JOIN cell USING (cell_x, cell_y)
          WHERE zone.kind IN ('explored', 'inferred')
       ), fresh AS (
         -- One cell after another, so that each cell's zone is prepared for the test once.
         SELECT chunk.*
           FROM (SELECT * FROM chunk ORDER BY cell_x, cell_y) AS chunk
           LEFT JOIN LATERAL (SELECT cleared.geom
                                FROM cleared
                               WHERE (cleared.cell_x, cleared.cell_y) = (chunk.cell_x, chunk.cell_y)
                                 AND cleared.kind = 'explored') AS explored
             ON true
           LEFT JOIN LATERAL (SELECT cleared.geom
                                FROM cleared
                               WHERE (cleared.cell_x, cleared.cell_y) = (chunk.cell_x, chunk.cell_y)
                                 AND cleared.kind = 'inferred') AS inferred
             ON chunk.kind = 'inferred',
           -- The latitude furthest from the equator the box reaches, where its degrees of longitude are shortest.
           LATERAL (SELECT GREATEST(abs(ST_YMin(chunk.geom)), abs(ST_YMax(chunk.geom))) + $4::float8 AS latitude)
             AS farthest,
           -- Near the poles no box in degrees holds the buffer: the piece is buffered.
           LATERAL (SELECT CASE WHEN farthest.latitude < 89
                                THEN ST_Expand(chunk.geom, $4::float8 / cos(radians(farthest.latitude)), $4::float8)
                           END AS geom) AS box
          WHERE NOT coalesce(chunk.kind IN ('explored', 'inferred')
                             AND (ST_Covers(explored.geom, box.geom) OR ST_Covers(inferred.geom, box.geom)),
                             false)
       ), chained AS (
         -- Up to a few pieces that follow one another make up a line, buffered at once: the same as each piece on its
         -- own, at a fraction of the work. Longer lines would often overlap themselves, which buffering does slowly.
         SELECT cell_x, cell_y, kind, line.geom
           FROM (SELECT cell_x, cell_y, kind, ST_LineMerge(ST_Collect(geom ORDER BY id)) AS geom
                   FROM (SELECT *, (row_number() OVER (PARTITION BY cell_x, cell_y, kind ORDER BY id)) / $5 AS chain
                           FROM fresh
                          WHERE ST_GeometryType(geom) = 'ST_LineString') AS piece
                  GROUP BY cell_x, cell_y, kind, chain) AS piece,
                ST_Dump(piece.geom) AS line
          UNION ALL
         SELECT cell_x, cell_y, kind, geom FROM fresh WHERE ST_GeometryType(geom) = 'ST_Point'
       ), sight AS (
         SELECT cell_x, cell_y, kind, ST_Buffer(geom::geography, $3)::geometry AS geom FROM chained
       ), added AS (
         SELECT cell_x, cell_y, kind,
                CASE WHEN ST_XMax(geom) - ST_XMin(geom) > 180
                     THEN ST_WrapX(ST_ShiftLongitude(geom), 180, -360)
                     ELSE geom
                END AS geom
           FROM sight
       ), joined AS MATERIALIZED (
         SELECT cell_x, cell_y, kind, ST_Union(geom) AS geom FROM added GROUP BY cell_x, cell_y, kind
       ), merged AS (
         -- Adding what is new, merged first, to the cell's zone so far, which is far larger.
         SELECT joined.cell_x, joined.cell_y, joined.kind,
                ST_Multi(ST_CollectionExtract(coalesce(ST_Union(zone.geom, joined.geom), joined.geom), 3)) AS geom
           FROM joined
           LEFT JOIN zone USING (cell_x, cell_y, kind)
       ), ${keepPreviousZones ? `kept AS (
         INSERT INTO previous_zone
         SELECT joined.cell_x, joined.cell_y, joined.kind, zone.geom
           FROM joined
           LEFT JOIN zone USING (cell_x, cell_y, kind)
         ON CONFLICT DO NOTHING
       ), ` : ""}replaced AS (
         DELETE FROM zone USING joined
          WHERE (zone.cell_x, zone.cell_y, zone.kind) = (joined.cell_x, joined.cell_y, joined.kind)
       ), stored AS (
         INSERT INTO zone (kind, geom, cell_x, cell_y) SELECT kind, geom, cell_x, cell_y FROM merged
       )
       SELECT max(id)::text AS last FROM chunk`,
      [after, pieces, settings.sightRadiusMeters, reach, PIECES_IN_A_LINE],
    );
    const last = rows[0]?.last;
    if (!last) break;
    after = last;
  }
  await client.query("DROP TABLE fed");
}
