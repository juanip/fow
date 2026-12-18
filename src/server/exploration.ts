import type pg from "pg";
import type { Settings } from "./settings.ts";
import { CELL_DEGREES, refreshZoneOverview } from "./zone-overview.ts";

/** Raise it whenever the same History gives different zones, so that the stored ones are recomputed. */
const EXPLORATION_VERSION = 4;
// Arbitrary key so that concurrent recomputations run one after the other, each seeing the previous one's Points.
const RECOMPUTE_LOCK = 4_242_002;

/**
 * How long the pieces of a Leg are. Each piece is buffered in a projection fitted to it, where its straight line
 * stays within centimeters of the great-circle arc and the Sight Radius keeps its width; a long Leg buffered whole
 * would be projected onto a world map, which bends its arc and stretches its width.
 */
const LEG_PIECE_METERS = 10_000;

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
const MIN_METERS_PER_DEGREE = 110_000;

/** The cell, of Exploration's grid, that a longitude or a latitude (SQL expressions) lies in. */
const cellX = (lon: string) =>
  `least(${String(360 / CELL_DEGREES - 1)}, floor((${lon} + 180) / ${String(CELL_DEGREES)}))::int`;
const cellY = (lat: string) =>
  `least(${String(180 / CELL_DEGREES - 1)}, floor((${lat} + 90) / ${String(CELL_DEGREES)}))::int`;

/**
 * Waits for the right to change the stored zones, and holds it until the transaction ends: whatever changes them, or
 * what they derive from, runs one after the other, each seeing what the previous one committed.
 */
export async function lockExploration(client: pg.ClientBase): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [RECOMPUTE_LOCK]);
}

/** What the stored zones depend on besides the History, in the order of the `exploration` table's columns. */
function computedWith(settings: Settings): number[] {
  return [EXPLORATION_VERSION, settings.sightRadiusMeters, settings.explorationSpeedKmh, settings.accuracyThresholdMeters];
}

/**
 * Recomputes the stored zones if an older version of Exploration, or other Settings, computed them, and tells whether
 * it did. Run it inside a transaction.
 */
export async function recomputeOutdatedZones(client: pg.ClientBase, settings: Settings): Promise<boolean> {
  await lockExploration(client);
  const { rowCount } = await client.query(
    `SELECT FROM exploration
      WHERE version >= $1 AND sight_radius_m = $2 AND exploration_speed_kmh = $3 AND accuracy_threshold_m = $4`,
    computedWith(settings),
  );
  if (rowCount !== 0) return false;
  await recomputeZones(client, settings);
  return true;
}

/**
 * Recomputes the stored Legs, Explored Zone and Transit Zone from the whole History. Run it inside a transaction.
 */
export async function recomputeZones(client: pg.ClientBase, settings: Settings): Promise<void> {
  await lockExploration(client);
  await client.query("DELETE FROM exploration");
  await client.query(
    `INSERT INTO exploration (version, sight_radius_m, exploration_speed_kmh, accuracy_threshold_m)
     VALUES ($1, $2, $3, $4)`,
    computedWith(settings),
  );
  await client.query("DELETE FROM zone");
  await client.query("DELETE FROM leg");
  await client.query(
    insertLegPieces(
      `SELECT id, geom, recorded_at, continuous,
              CASE WHEN continuous THEN lag(geom) OVER history END AS previous,
              CASE WHEN continuous THEN lag(recorded_at) OVER history END AS previous_at
         FROM point
        WHERE best_accuracy_m <= $1
       WINDOW history AS (PARTITION BY continuous ORDER BY recorded_at, id)`,
    ),
    [settings.accuracyThresholdMeters, settings.explorationSpeedKmh, LEG_PIECE_METERS],
  );
  await client.query("CREATE TEMP TABLE fed (id bigint PRIMARY KEY) ON COMMIT DROP");
  await client.query("INSERT INTO fed SELECT id FROM leg");
  await addToZones(client, settings);
  await refreshZoneOverview(client);
}

/**
 * Brings the stored Legs and zones up to date with the Points added to the History, made precise, or made to take
 * part in Legs or not, since they were computed: only the cells those Points change are touched. Run it inside a transaction.
 */
export async function updateZones(client: pg.ClientBase, settings: Settings): Promise<void> {
  await lockExploration(client);
  // With no Legs yet, the whole History is new: deriving all of its Legs at once is faster.
  const { rowCount } = await client.query("SELECT FROM leg LIMIT 1");
  if (rowCount === 0) {
    await recomputeZones(client, settings);
    return;
  }
  // A precise Point that brings no piece is new, or was imprecise until now; one whose pieces were derived while it
  // took part in Legs, or didn't, has since changed. Its own pieces are derived anew. If it takes part in Legs, or did,
  // so is the Leg leaving it, which takes the place of the Leg that arrived at the next precise continuous Point.
  await client.query(
    `CREATE TEMP TABLE arrived ON COMMIT DROP AS
     SELECT id, recorded_at,
            continuous OR EXISTS (SELECT FROM leg WHERE leg.point_id = point.id AND leg.point_continuous)
              AS in_legs_now_or_before
       FROM point
      WHERE best_accuracy_m <= $1
        AND NOT EXISTS (SELECT FROM leg WHERE leg.point_id = point.id AND leg.point_continuous = point.continuous)`,
    [settings.accuracyThresholdMeters],
  );
  await client.query(
    `CREATE TEMP TABLE relegged ON COMMIT DROP AS
     SELECT id FROM arrived
      UNION
     SELECT next.id
       FROM arrived,
            LATERAL (SELECT id FROM point AS later
                      WHERE later.best_accuracy_m <= $1
                        AND later.continuous
                        AND (later.recorded_at, later.id) > (arrived.recorded_at, arrived.id)
                      ORDER BY later.recorded_at, later.id
                      LIMIT 1) AS next
      WHERE arrived.in_legs_now_or_before`,
    [settings.accuracyThresholdMeters],
  );
  // The cells of the pieces taken away lose what those pieces cleared: they are made again from all of theirs.
  await client.query("CREATE TEMP TABLE remade_cell (cell_x integer, cell_y integer) ON COMMIT DROP");
  await client.query(
    `WITH removed AS (DELETE FROM leg USING relegged WHERE leg.point_id = relegged.id RETURNING cell_x, cell_y)
     INSERT INTO remade_cell SELECT DISTINCT cell_x, cell_y FROM removed`,
  );
  await client.query("CREATE TEMP TABLE fed (id bigint PRIMARY KEY) ON COMMIT DROP");
  await client.query(
    `WITH added AS (
       ${insertLegPieces(
         `SELECT point.id, point.geom, point.recorded_at, point.continuous,
                 before.geom AS previous, before.recorded_at AS previous_at
            FROM relegged
            JOIN point USING (id)
            LEFT JOIN LATERAL (SELECT geom, recorded_at FROM point AS earlier
                                WHERE earlier.best_accuracy_m <= $1
                                  AND earlier.continuous
                                  AND (earlier.recorded_at, earlier.id) < (point.recorded_at, point.id)
                                ORDER BY earlier.recorded_at DESC, earlier.id DESC
                                LIMIT 1) AS before ON point.continuous`,
       )}
       RETURNING id
     )
     INSERT INTO fed SELECT id FROM added`,
    [settings.accuracyThresholdMeters, settings.explorationSpeedKmh, LEG_PIECE_METERS],
  );
  await client.query(
    "DELETE FROM zone USING remade_cell WHERE (zone.cell_x, zone.cell_y) = (remade_cell.cell_x, remade_cell.cell_y)",
  );
  await client.query(
    `INSERT INTO fed
     SELECT id FROM leg JOIN remade_cell USING (cell_x, cell_y)
     ON CONFLICT DO NOTHING`,
  );
  await addToZones(client, settings);
  await refreshZoneOverview(client);
  await client.query("DROP TABLE arrived, relegged, remade_cell");
}

/**
 * The statement that stores the pieces of the Legs arriving at the Points `consecutive` gives (each with whether it is
 * continuous and, if it is, the precise continuous Point before it in the History, if any), in the order they were
 * recorded. Its parameters are the accuracy threshold, the Exploration Speed and the length of a piece.
 *
 * Only Points of Continuous Sources take part in Legs: a Point of Sporadic Sources alone clears its own Sight Radius,
 * and the Legs between continuous Points skip it. Each continuous Point brings the Leg from the one before it, if any:
 * there is none when both lie in the same place, or when they lie at opposite ends of the globe, where no single
 * shortest line joins them. A Leg is fast when covering its
 * great-circle distance in the time between its ends takes more than the Exploration Speed; with no time between
 * them it has no speed, and is not fast. A slow Leg's buffer is Explored Zone and, rounded at its ends, covers the
 * Sight Radius around both. A fast one's is transited, so a Point no slow Leg arrives at clears its own Sight Radius.
 * Legs are cut into pieces along the great-circle arc (segmentizing as geography).
 */
function insertLegPieces(consecutive: string): string {
  return `INSERT INTO leg (point_id, point_continuous, kind, cell_x, cell_y, geom)
     WITH consecutive AS (
       ${consecutive}
     ), joined AS (
       SELECT *,
              previous IS NOT NULL
              AND NOT ST_Equals(previous, geom)
              AND NOT (ST_Y(previous) = -ST_Y(geom)
                       AND (abs(ST_Y(geom)) = 90 OR abs(ST_X(previous) - ST_X(geom)) = 180)) AS has_leg
         FROM consecutive
     ), leg AS (
       SELECT *,
              has_leg
              AND recorded_at <> previous_at
              AND ST_Distance(previous::geography, geom::geography)
                  > $2::float8 / 3.6 * extract(epoch FROM recorded_at - previous_at) AS fast
         FROM joined
     ), piece AS (
       SELECT id, continuous, recorded_at, 0 AS piece_index, 'explored' AS kind, geom, geom AS start
         FROM leg
        WHERE NOT has_leg OR fast
       UNION ALL
       SELECT leg.id, leg.continuous, leg.recorded_at, leg_piece.path[1],
              CASE WHEN leg.fast THEN 'transit' ELSE 'explored' END, leg_piece.geom, ST_StartPoint(leg_piece.geom)
         FROM leg,
              ST_DumpSegments(ST_Segmentize(ST_MakeLine(leg.previous, leg.geom)::geography, $3)::geometry)
                AS leg_piece
        WHERE leg.has_leg
     )
     SELECT id, continuous, kind, ${cellX("ST_X(start)")}, ${cellY("ST_Y(start)")}, geom
       FROM piece
      ORDER BY recorded_at, id, piece_index`;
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
 * a piece whose cell's Explored Zone so far already covers the box around it, as far as the Sight Radius reaches in
 * any direction, is not buffered at all. The box is measured in degrees with fewer meters to a degree than anywhere on
 * the globe, and a margin for the projection each buffer is measured in, so it always holds the buffer.
 */
async function addToZones(client: pg.ClientBase, settings: Settings): Promise<void> {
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
         SELECT zone.cell_x, zone.cell_y, zone.geom
           FROM zone JOIN cell USING (cell_x, cell_y)
          WHERE zone.kind = 'explored'
       ), fresh AS (
         -- One cell after another, so that each cell's zone is prepared for the test once.
         SELECT chunk.*
           FROM (SELECT * FROM chunk ORDER BY cell_x, cell_y) AS chunk
           LEFT JOIN LATERAL (SELECT cleared.geom
                                FROM cleared
                               WHERE (cleared.cell_x, cleared.cell_y) = (chunk.cell_x, chunk.cell_y)) AS cleared
             ON true,
           -- The latitude furthest from the equator the box reaches, where its degrees of longitude are shortest.
           LATERAL (SELECT GREATEST(abs(ST_YMin(chunk.geom)), abs(ST_YMax(chunk.geom))) + $4::float8 AS latitude)
             AS farthest
          WHERE NOT coalesce(chunk.kind = 'explored'
                             AND farthest.latitude < 89
                             AND ST_Covers(cleared.geom,
                                           ST_Expand(chunk.geom,
                                                     $4::float8 / cos(radians(farthest.latitude)),
                                                     $4::float8)),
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
       ), replaced AS (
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
