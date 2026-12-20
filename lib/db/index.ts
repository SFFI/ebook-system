import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_SQL } from "./schema";

export type SqliteDatabase = DatabaseSync;

interface GlobalDbCache {
  __ebookDbMap?: Map<string, DatabaseSync>;
}

const globalCache = globalThis as unknown as GlobalDbCache;

export function getDatabasePath(): string {
  const configured = process.env.DATABASE_PATH;
  if (configured) {
    return path.resolve(configured);
  }
  return path.resolve(process.cwd(), "data", "ebook.db");
}

export function getDb(dbPath?: string): DatabaseSync {
  const resolvedPath =
    dbPath === ":memory:"
      ? ":memory:"
      : dbPath
        ? path.resolve(dbPath)
        : getDatabasePath();
  if (!globalCache.__ebookDbMap) {
    globalCache.__ebookDbMap = new Map();
  }

  const cached = globalCache.__ebookDbMap.get(resolvedPath);
  if (cached) {
    return cached;
  }

  if (resolvedPath !== ":memory:") {
    fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  }

  const db = new DatabaseSync(resolvedPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  initSchema(db);

  globalCache.__ebookDbMap.set(resolvedPath, db);
  return db;
}

export function initSchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL);
  const bookCols = db
    .prepare("PRAGMA table_info(books)")
    .all() as { name: string }[];
  const colNames = new Set(bookCols.map((c) => c.name));
  if (!colNames.has("file_hash")) {
    db.exec("ALTER TABLE books ADD COLUMN file_hash TEXT");
  }
  if (!colNames.has("file_fingerprint")) {
    db.exec("ALTER TABLE books ADD COLUMN file_fingerprint TEXT");
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_file_hash ON books(file_hash)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_file_fingerprint ON books(file_fingerprint)");
}

export function resetDbForPath(dbPath: string): void {
  const resolvedPath = path.resolve(dbPath);
  const cached = globalCache.__ebookDbMap?.get(resolvedPath);
  if (cached) {
    try {
      cached.close();
    } catch {
      // ignore close errors
    }
    globalCache.__ebookDbMap?.delete(resolvedPath);
  }
  if (fs.existsSync(resolvedPath)) {
    try {
      fs.unlinkSync(resolvedPath);
    } catch {
      // ignore if file locked momentarily
    }
  }
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    const p = `${resolvedPath}${suffix}`;
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}
