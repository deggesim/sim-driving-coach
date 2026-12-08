import Database from "better-sqlite3";
import path from "path";
import type {
  GameSource,
  TrackMapGeometry,
  ZoneData,
} from "../../shared/types.js";
import { R3E_CORNERS } from "./r3e-corners.js";

let _db: Database.Database | null = null;

const seedR3ECorners = (db: Database.Database): void => {
  const count = (
    db.prepare(`SELECT COUNT(*) as n FROM corner_names_r3e`).get() as {
      n: number;
    }
  ).n;
  if (count > 0) return;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO corner_names_r3e (track, layout, dist_min, dist_max, name) VALUES (?, ?, ?, ?, ?)`,
  );
  db.transaction(() => {
    for (const c of R3E_CORNERS) {
      insert.run(c.track, c.layout, c.distMin, c.distMax, c.name);
    }
  })();
  console.log(`[DB] Seeded ${R3E_CORNERS.length} R3E corner entries`);
};

const initSchema = (db: Database.Database): void => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS baseline_r3e (
      car       INTEGER NOT NULL,
      track     INTEGER NOT NULL,
      layout    INTEGER NOT NULL,
      zone_id   INTEGER NOT NULL,
      data      TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (car, track, layout, zone_id)
    );

    CREATE TABLE IF NOT EXISTS baseline_ace (
      car       TEXT NOT NULL,
      track     TEXT NOT NULL,
      layout    TEXT NOT NULL,
      zone_id   INTEGER NOT NULL,
      data      TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (car, track, layout, zone_id)
    );

    CREATE TABLE IF NOT EXISTS baseline_tc_zones_r3e (
      car       INTEGER NOT NULL,
      track     INTEGER NOT NULL,
      layout    INTEGER NOT NULL,
      zone_id   INTEGER NOT NULL,
      PRIMARY KEY (car, track, layout, zone_id)
    );

    CREATE TABLE IF NOT EXISTS baseline_tc_zones_ace (
      car       TEXT NOT NULL,
      track     TEXT NOT NULL,
      layout    TEXT NOT NULL,
      zone_id   INTEGER NOT NULL,
      PRIMARY KEY (car, track, layout, zone_id)
    );

    CREATE TABLE IF NOT EXISTS baseline_abs_zones_r3e (
      car       INTEGER NOT NULL,
      track     INTEGER NOT NULL,
      layout    INTEGER NOT NULL,
      zone_id   INTEGER NOT NULL,
      PRIMARY KEY (car, track, layout, zone_id)
    );

    CREATE TABLE IF NOT EXISTS baseline_abs_zones_ace (
      car       TEXT NOT NULL,
      track     TEXT NOT NULL,
      layout    TEXT NOT NULL,
      zone_id   INTEGER NOT NULL,
      PRIMARY KEY (car, track, layout, zone_id)
    );

    CREATE TABLE IF NOT EXISTS corner_names_r3e (
      track     INTEGER NOT NULL,
      layout    INTEGER NOT NULL,
      dist_min  REAL NOT NULL,
      dist_max  REAL NOT NULL,
      name      TEXT NOT NULL,
      PRIMARY KEY (track, layout, dist_min)
    );

    CREATE TABLE IF NOT EXISTS corner_names_ace (
      track     TEXT NOT NULL,
      layout    TEXT NOT NULL,
      dist_min  REAL NOT NULL,
      dist_max  REAL NOT NULL,
      name      TEXT NOT NULL,
      PRIMARY KEY (track, layout, dist_min)
    );

    CREATE TABLE IF NOT EXISTS sessions_r3e (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      car          TEXT NOT NULL,
      track        TEXT NOT NULL,
      layout       TEXT NOT NULL,
      session_type TEXT NOT NULL DEFAULT 'practice',
      started_at   TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at     TEXT,
      best_lap     REAL,
      lap_count    INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS session_setups_r3e (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id        INTEGER NOT NULL REFERENCES sessions_r3e(id) ON DELETE CASCADE,
      loaded_at         TEXT NOT NULL DEFAULT (datetime('now')),
      setup_json        TEXT NOT NULL,
      setup_screenshots TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_setups_r3e_session ON session_setups_r3e(session_id);

    CREATE TABLE IF NOT EXISTS laps_r3e (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id    INTEGER NOT NULL REFERENCES sessions_r3e(id) ON DELETE CASCADE,
      setup_id      INTEGER REFERENCES session_setups_r3e(id) ON DELETE SET NULL,
      lap_number    INTEGER NOT NULL,
      lap_time      REAL NOT NULL,
      sector1       REAL,
      sector2       REAL,
      sector3       REAL,
      valid         INTEGER NOT NULL DEFAULT 1,
      zones_json    TEXT,
      frames_blob   BLOB,
      recorded_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_laps_r3e_session ON laps_r3e(session_id);

    CREATE TABLE IF NOT EXISTS session_analyses_r3e (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id        INTEGER NOT NULL REFERENCES sessions_r3e(id) ON DELETE CASCADE,
      version           INTEGER NOT NULL,
      synthesis         TEXT NOT NULL,
      summary           TEXT,
      detail            TEXT,
      created_at        TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_analyses_r3e_session ON session_analyses_r3e(session_id);

    CREATE TABLE IF NOT EXISTS sessions_ace (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      car          TEXT NOT NULL,
      track        TEXT NOT NULL,
      layout       TEXT NOT NULL,
      session_type TEXT NOT NULL DEFAULT 'practice',
      started_at   TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at     TEXT,
      best_lap     REAL,
      lap_count    INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS session_setups_ace (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id        INTEGER NOT NULL REFERENCES sessions_ace(id) ON DELETE CASCADE,
      loaded_at         TEXT NOT NULL DEFAULT (datetime('now')),
      setup_json        TEXT NOT NULL,
      setup_screenshots TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_setups_ace_session ON session_setups_ace(session_id);

    CREATE TABLE IF NOT EXISTS laps_ace (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id    INTEGER NOT NULL REFERENCES sessions_ace(id) ON DELETE CASCADE,
      setup_id      INTEGER REFERENCES session_setups_ace(id) ON DELETE SET NULL,
      lap_number    INTEGER NOT NULL,
      lap_time      REAL NOT NULL,
      sector1       REAL,
      sector2       REAL,
      sector3       REAL,
      valid         INTEGER NOT NULL DEFAULT 1,
      zones_json    TEXT,
      frames_blob   BLOB,
      recorded_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_laps_ace_session ON laps_ace(session_id);

    CREATE TABLE IF NOT EXISTS session_analyses_ace (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id        INTEGER NOT NULL REFERENCES sessions_ace(id) ON DELETE CASCADE,
      version           INTEGER NOT NULL,
      synthesis         TEXT NOT NULL,
      summary           TEXT,
      detail            TEXT,
      created_at        TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(session_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_analyses_ace_session ON session_analyses_ace(session_id);

    CREATE TABLE IF NOT EXISTS app_config (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS track_maps_r3e (
      track      INTEGER NOT NULL,
      layout     INTEGER NOT NULL,
      geometry   TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (track, layout)
    );

    CREATE TABLE IF NOT EXISTS track_maps_ace (
      track      TEXT NOT NULL,
      layout     TEXT NOT NULL,
      geometry   TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (track, layout)
    );

    -- ── AMS2 tables (mirror ACE: string identifiers) ──
    CREATE TABLE IF NOT EXISTS baseline_ams2 (
      car TEXT NOT NULL, track TEXT NOT NULL, layout TEXT NOT NULL, zone_id INTEGER NOT NULL,
      data TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (car, track, layout, zone_id)
    );
    CREATE TABLE IF NOT EXISTS baseline_tc_zones_ams2 (
      car TEXT NOT NULL, track TEXT NOT NULL, layout TEXT NOT NULL, zone_id INTEGER NOT NULL,
      PRIMARY KEY (car, track, layout, zone_id)
    );
    CREATE TABLE IF NOT EXISTS baseline_abs_zones_ams2 (
      car TEXT NOT NULL, track TEXT NOT NULL, layout TEXT NOT NULL, zone_id INTEGER NOT NULL,
      PRIMARY KEY (car, track, layout, zone_id)
    );
    CREATE TABLE IF NOT EXISTS corner_names_ams2 (
      track TEXT NOT NULL, layout TEXT NOT NULL, dist_min REAL NOT NULL, dist_max REAL NOT NULL,
      name TEXT NOT NULL, PRIMARY KEY (track, layout, dist_min)
    );
    CREATE TABLE IF NOT EXISTS sessions_ams2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT, car TEXT NOT NULL, track TEXT NOT NULL, layout TEXT NOT NULL,
      session_type TEXT NOT NULL DEFAULT 'practice', started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT, best_lap REAL, lap_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS session_setups_ams2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions_ams2(id) ON DELETE CASCADE,
      loaded_at TEXT NOT NULL DEFAULT (datetime('now')), setup_json TEXT NOT NULL, setup_screenshots TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_setups_ams2_session ON session_setups_ams2(session_id);
    CREATE TABLE IF NOT EXISTS laps_ams2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions_ams2(id) ON DELETE CASCADE,
      setup_id INTEGER REFERENCES session_setups_ams2(id) ON DELETE SET NULL,
      lap_number INTEGER NOT NULL, lap_time REAL NOT NULL, sector1 REAL, sector2 REAL, sector3 REAL,
      valid INTEGER NOT NULL DEFAULT 1, zones_json TEXT, frames_blob BLOB,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_laps_ams2_session ON laps_ams2(session_id);
    CREATE TABLE IF NOT EXISTS session_analyses_ams2 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES sessions_ams2(id) ON DELETE CASCADE,
      version INTEGER NOT NULL, synthesis TEXT NOT NULL, summary TEXT, detail TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(session_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_analyses_ams2_session ON session_analyses_ams2(session_id);
    CREATE TABLE IF NOT EXISTS track_maps_ams2 (
      track TEXT NOT NULL, layout TEXT NOT NULL, geometry TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (track, layout)
    );
  `);

  seedR3ECorners(db);
};

const migrateSchema = (db: Database.Database): void => {
  const migrations: string[] = [
    `ALTER TABLE sessions_r3e ADD COLUMN leaderboard_mode INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE sessions_r3e ADD COLUMN fixed_setup      INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE sessions_ace ADD COLUMN leaderboard_mode INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE sessions_ace ADD COLUMN fixed_setup      INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE session_analyses_r3e ADD COLUMN comments_json TEXT`,
    `ALTER TABLE session_analyses_ace ADD COLUMN comments_json TEXT`,
    `ALTER TABLE sessions_ams2 ADD COLUMN leaderboard_mode INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE sessions_ams2 ADD COLUMN fixed_setup      INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE session_analyses_ams2 ADD COLUMN comments_json TEXT`,
    // Two-tier analysis: rename columns + add on-demand detail (guarded, per game)
    `ALTER TABLE session_analyses_r3e RENAME COLUMN template_v3 TO synthesis`,
    `ALTER TABLE session_analyses_r3e RENAME COLUMN section5_summary TO summary`,
    `ALTER TABLE session_analyses_r3e ADD COLUMN detail TEXT`,
    `ALTER TABLE session_analyses_ace RENAME COLUMN template_v3 TO synthesis`,
    `ALTER TABLE session_analyses_ace RENAME COLUMN section5_summary TO summary`,
    `ALTER TABLE session_analyses_ace ADD COLUMN detail TEXT`,
    `ALTER TABLE session_analyses_ams2 RENAME COLUMN template_v3 TO synthesis`,
    `ALTER TABLE session_analyses_ams2 RENAME COLUMN section5_summary TO summary`,
    `ALTER TABLE session_analyses_ams2 ADD COLUMN detail TEXT`,
    ...["r3e", "ace", "ams2"].flatMap((g) => [
      `ALTER TABLE session_analyses_${g} ADD COLUMN cost_l1 REAL`,
      `ALTER TABLE session_analyses_${g} ADD COLUMN cost_l2 REAL`,
    ]),
  ];
  for (const sql of migrations) {
    try {
      db.prepare(sql).run();
    } catch {
      // Colonna già esistente - ignorato
    }
  }
  // v1: R3E sectors were stored cumulative (see splitSectors in r3e-struct.ts).
  // Not idempotent, hence user_version. SET reads the row before the update.
  if (db.pragma("user_version", { simple: true }) === 0)
    db.transaction(() => {
      db.prepare(
        `UPDATE laps_r3e SET
           sector2 = CASE WHEN sector1 > 0 AND sector2 > 0 THEN sector2 - sector1 END,
           sector3 = CASE WHEN sector2 > 0 AND sector3 > 0 THEN sector3 - sector2 END`,
      ).run();
      db.pragma("user_version = 1");
    })();
};

export const getDb = (userDataPath: string): Database.Database => {
  if (_db) return _db;

  const dbPath = path.join(userDataPath, "sim-driving-coach.db");
  _db = new Database(dbPath);
  _db.pragma("journal_mode = WAL");
  _db.pragma("foreign_keys = ON");

  initSchema(_db);
  migrateSchema(_db);
  return _db;
};

/**
 * Look up the official corner name for a given track distance.
 * Returns null if no corner is mapped at that distance.
 */
export const getCornerName = (
  db: Database.Database,
  game: GameSource,
  track: number | string,
  layout: number | string,
  dist: number,
): string | null => {
  const table = `corner_names_${game}`;
  const row = db
    .prepare(
      `SELECT name FROM ${table}
       WHERE track = ? AND layout = ? AND dist_min <= ? AND dist_max >= ?
       LIMIT 1`,
    )
    .get(track, layout, dist, dist) as { name: string } | undefined;

  return row?.name ?? null;
};

export const hasCornerNames = (
  db: Database.Database,
  game: GameSource,
  track: number | string,
  layout: number | string,
): boolean => {
  const table = `corner_names_${game}`;
  const row = db
    .prepare(`SELECT 1 FROM ${table} WHERE track = ? AND layout = ? LIMIT 1`)
    .get(track, layout);
  return row !== undefined;
};

/**
 * Derive corner names from the first lap's zone data.
 * Zones with significant braking (maxBrakePct >= 0.2) are grouped into corners
 * and named "Turn 1", "Turn 2", etc. by distance order.
 */
export const seedCornersFromLap = (
  db: Database.Database,
  game: GameSource,
  track: number | string,
  layout: number | string,
  zones: ZoneData[],
): void => {
  const ZONE_M = 50;
  const BRAKE_THRESHOLD = 0.2;

  const brakingZones = zones
    .filter((z) => z.maxBrakePct >= BRAKE_THRESHOLD)
    .map((z) => z.zone)
    .sort((a, b) => a - b);

  if (brakingZones.length === 0) return;

  // Group consecutive zone IDs (gap ≤ 2 allowed to bridge short coasting frames)
  const groups: Array<{ start: number; end: number }> = [];
  let current: { start: number; end: number } | null = null;
  for (const zoneId of brakingZones) {
    if (!current) {
      current = { start: zoneId, end: zoneId };
    } else if (zoneId <= current.end + 2) {
      current.end = zoneId;
    } else {
      groups.push(current);
      current = { start: zoneId, end: zoneId };
    }
  }
  if (current) groups.push(current);

  const table = `corner_names_${game}`;
  const insert = db.prepare(`
    INSERT OR IGNORE INTO ${table} (track, layout, dist_min, dist_max, name)
    VALUES (?, ?, ?, ?, ?)
  `);

  db.transaction(() => {
    groups.forEach((g, i) => {
      insert.run(
        track,
        layout,
        g.start * ZONE_M,
        (g.end + 1) * ZONE_M,
        `Turn ${i + 1}`,
      );
    });
  })();

  console.log(`[DB] Seeded ${groups.length} corner(s) for ${track}|${layout}`);
};

/**
 * Track map persistence (one geometry per game/track/layout - global across cars).
 */
export const getTrackMap = (
  db: Database.Database,
  game: GameSource,
  track: number | string,
  layout: number | string,
): TrackMapGeometry | null => {
  const table = `track_maps_${game}`;
  const row = db
    .prepare(`SELECT geometry FROM ${table} WHERE track = ? AND layout = ?`)
    .get(track, layout) as { geometry: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.geometry) as TrackMapGeometry;
  } catch {
    return null;
  }
};

export const saveTrackMap = (
  db: Database.Database,
  game: GameSource,
  track: number | string,
  layout: number | string,
  geometry: TrackMapGeometry,
): void => {
  const table = `track_maps_${game}`;
  db.prepare(
    `INSERT OR REPLACE INTO ${table} (track, layout, geometry, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(track, layout, JSON.stringify(geometry), new Date().toISOString());
};

export const closeDb = (): void => {
  if (_db) {
    _db.close();
    _db = null;
  }
};
