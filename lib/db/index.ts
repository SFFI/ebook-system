import crypto from "node:crypto";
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

function migrateBooksFormatConstraintIfNeeded(db: DatabaseSync): void {
  const row = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'books'"
    )
    .get() as { sql: string | null } | undefined;

  if (!row?.sql || row.sql.includes("'AZW3'")) {
    return;
  }

  // Rebuild books table to widen CHECK(format IN (...)) for existing SQLite databases
  db.exec("PRAGMA foreign_keys = OFF;");
  try {
    db.exec("BEGIN IMMEDIATE;");
    try {
      db.exec(`
        CREATE TABLE books__mobi_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          public_id TEXT,
          title TEXT NOT NULL,
          subtitle TEXT,
          author TEXT NOT NULL,
          rating REAL,
          publisher TEXT,
          publish_date TEXT,
          isbn TEXT,
          format TEXT NOT NULL CHECK (format IN ('EPUB', 'TXT', 'PDF', 'MD', 'MOBI', 'AZW3')),
          read_status TEXT NOT NULL DEFAULT 'UNREAD' CHECK (read_status IN ('UNREAD', 'READING', 'READ', 'SHELVED')),
          tags_json TEXT NOT NULL DEFAULT '[]',
          category_id INTEGER,
          series_id INTEGER,
          series_order INTEGER,
          summary TEXT,
          file_path TEXT NOT NULL,
          file_size INTEGER NOT NULL DEFAULT 0,
          file_hash TEXT,
          file_fingerprint TEXT,
          cover_path TEXT,
          cover_source TEXT NOT NULL DEFAULT 'GENERATED' CHECK (cover_source IN ('UPLOAD', 'EPUB', 'GENERATED')),
          visibility TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'RESTRICTED', 'PRIVATE')),
          uploaded_by INTEGER,
          publish_request_status TEXT NOT NULL DEFAULT 'NONE' CHECK (publish_request_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED')),
          publish_requested_by INTEGER,
          publish_requested_at TEXT,
          publish_reviewed_by INTEGER,
          publish_reviewed_at TEXT,
          publish_review_note TEXT,
          share_token TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
          FOREIGN KEY (series_id) REFERENCES series(id) ON DELETE SET NULL,
          FOREIGN KEY (uploaded_by) REFERENCES users(id) ON DELETE SET NULL,
          FOREIGN KEY (publish_requested_by) REFERENCES users(id) ON DELETE SET NULL,
          FOREIGN KEY (publish_reviewed_by) REFERENCES users(id) ON DELETE SET NULL
        );
        INSERT INTO books__mobi_migrated (
          id, public_id, title, subtitle, author, rating, publisher, publish_date, isbn,
          format, read_status, tags_json, category_id, series_id, series_order,
          summary, file_path, file_size, file_hash, file_fingerprint, cover_path,
          cover_source, visibility, uploaded_by,
          publish_request_status, publish_requested_by, publish_requested_at,
          publish_reviewed_by, publish_reviewed_at, publish_review_note,
          share_token,
          created_at, updated_at
        )
        SELECT
          id, public_id, title, subtitle, author, rating, publisher, publish_date, isbn,
          format, read_status, tags_json, category_id, series_id, series_order,
          summary, file_path, file_size, file_hash, file_fingerprint, cover_path,
          cover_source, visibility, uploaded_by,
          publish_request_status, publish_requested_by, publish_requested_at,
          publish_reviewed_by, publish_reviewed_at, publish_review_note,
          share_token,
          created_at, updated_at
        FROM books;
        DROP TABLE books;
        ALTER TABLE books__mobi_migrated RENAME TO books;
      `);
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  } finally {
    db.exec("PRAGMA foreign_keys = ON;");
  }
}

export function initSchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL);
  const bookCols = db
    .prepare("PRAGMA table_info(books)")
    .all() as { name: string }[];
  const colNames = new Set(bookCols.map((c) => c.name));
  if (!colNames.has("public_id")) {
    db.exec("ALTER TABLE books ADD COLUMN public_id TEXT");
  }
  if (!colNames.has("file_hash")) {
    db.exec("ALTER TABLE books ADD COLUMN file_hash TEXT");
  }
  if (!colNames.has("file_fingerprint")) {
    db.exec("ALTER TABLE books ADD COLUMN file_fingerprint TEXT");
  }
  if (!colNames.has("publish_request_status")) {
    db.exec(
      "ALTER TABLE books ADD COLUMN publish_request_status TEXT NOT NULL DEFAULT 'NONE' CHECK (publish_request_status IN ('NONE', 'PENDING', 'APPROVED', 'REJECTED'))"
    );
  }
  if (!colNames.has("publish_requested_by")) {
    db.exec("ALTER TABLE books ADD COLUMN publish_requested_by INTEGER");
  }
  if (!colNames.has("publish_requested_at")) {
    db.exec("ALTER TABLE books ADD COLUMN publish_requested_at TEXT");
  }
  if (!colNames.has("publish_reviewed_by")) {
    db.exec("ALTER TABLE books ADD COLUMN publish_reviewed_by INTEGER");
  }
  if (!colNames.has("publish_reviewed_at")) {
    db.exec("ALTER TABLE books ADD COLUMN publish_reviewed_at TEXT");
  }
  if (!colNames.has("publish_review_note")) {
    db.exec("ALTER TABLE books ADD COLUMN publish_review_note TEXT");
  }
  if (!colNames.has("share_token")) {
    db.exec("ALTER TABLE books ADD COLUMN share_token TEXT");
  }
  migrateBooksFormatConstraintIfNeeded(db);
  const missingPublicIdRows = db
    .prepare(
      "SELECT id FROM books WHERE public_id IS NULL OR TRIM(public_id) = ''"
    )
    .all() as { id: number }[];
  if (missingPublicIdRows.length > 0) {
    const updatePublicId = db.prepare(
      "UPDATE books SET public_id = ? WHERE id = ?"
    );
    db.exec("BEGIN IMMEDIATE;");
    try {
      for (const row of missingPublicIdRows) {
        updatePublicId.run(crypto.randomUUID(), row.id);
      }
      db.exec("COMMIT;");
    } catch (err) {
      db.exec("ROLLBACK;");
      throw err;
    }
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_category_id ON books(category_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_series_id ON books(series_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_visibility ON books(visibility)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_format ON books(format)");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_books_public_id ON books(public_id)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_file_hash ON books(file_hash)");
  db.exec("CREATE INDEX IF NOT EXISTS idx_books_file_fingerprint ON books(file_fingerprint)");
  db.exec(
    "CREATE INDEX IF NOT EXISTS idx_books_publish_request_status ON books(publish_request_status)"
  );
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_books_share_token ON books(share_token)");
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
