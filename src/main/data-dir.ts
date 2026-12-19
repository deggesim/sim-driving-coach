import fs from "fs";
import path from "path";
import type Database from "better-sqlite3";

const DB_FILE = "sim-driving-coach.db";
const BACKUP_KEEP = 14;
const BACKUP_RE = /^sim-driving-coach-\d{8}\.db$/;

/**
 * Where the app keeps its data. `SDC_DATA_DIR` wins; otherwise Documents, which
 * the user keeps on a separate disk (it survives a Windows reinstall).
 */
export const resolveDataDir = (documentsPath: string): string =>
  process.env.SDC_DATA_DIR || path.join(documentsPath, "sim-driving-coach");

/**
 * One-time move from the old userData (AppData\Roaming) to the new data dir:
 * only when the new dir holds no database yet and the old one does. Copies the
 * database with its WAL/SHM sidecars and the telemetry folder, leaves the
 * original untouched. Returns true when something was copied.
 */
export const migrateLegacyData = (
  legacyDir: string,
  dataDir: string,
): boolean => {
  if (path.resolve(legacyDir) === path.resolve(dataDir)) return false;
  if (fs.existsSync(path.join(dataDir, DB_FILE))) return false;
  if (!fs.existsSync(path.join(legacyDir, DB_FILE))) return false;
  fs.mkdirSync(dataDir, { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) {
    const src = path.join(legacyDir, DB_FILE + suffix);
    if (fs.existsSync(src))
      fs.copyFileSync(src, path.join(dataDir, DB_FILE + suffix));
  }
  const telemetry = path.join(legacyDir, "telemetry");
  if (fs.existsSync(telemetry))
    fs.cpSync(telemetry, path.join(dataDir, "telemetry"), { recursive: true });
  return true;
};

const today = (): string =>
  new Date().toISOString().slice(0, 10).replaceAll("-", "");

/**
 * Consistent snapshot of the open database (`VACUUM INTO` is safe with WAL and
 * a live connection), one file per day in `<dataDir>/backup`, same-day runs
 * overwrite it, the oldest beyond `BACKUP_KEEP` are deleted. Never throws:
 * a failed backup must not stop the app or its shutdown.
 */
export const backupDb = (db: Database.Database, dataDir: string): void => {
  try {
    const dir = path.join(dataDir, "backup");
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, "tmp.db");
    fs.rmSync(tmp, { force: true });
    db.exec(`VACUUM INTO '${tmp.replaceAll("'", "''")}'`);
    fs.renameSync(tmp, path.join(dir, `sim-driving-coach-${today()}.db`));
    const old = fs
      .readdirSync(dir)
      .filter((f) => BACKUP_RE.test(f))
      .toSorted();
    for (const f of old.slice(0, Math.max(0, old.length - BACKUP_KEEP)))
      fs.rmSync(path.join(dir, f), { force: true });
  } catch (err) {
    console.error("[backup] failed:", err);
  }
};
