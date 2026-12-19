import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDb, resetDbForPath, withTransaction } from "@/lib/db";

describe("SQLite schema & core constraints", () => {
  let tmpDir: string;
  let dbPath: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-db-test-"));
    dbPath = path.join(tmpDir, "test.db");
  });

  afterEach(() => {
    resetDbForPath(dbPath);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates all required tables and enforces foreign keys", () => {
    const db = getDb(dbPath);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as { name: string }[];

    const names = tables.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "book_user_access",
        "books",
        "categories",
        "reading_notes",
        "reading_progress",
        "series",
        "sessions",
        "shelf_items",
        "users",
      ])
    );

    // Insert a user and verify cascade deletion of dependent access & shelf items
    const ts = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run("reader1", "读者一", "r1@example.com", "hash", "USER", "ACTIVE", ts, ts);

    const user = db.prepare("SELECT id FROM users WHERE username = ?").get("reader1") as {
      id: number;
    };

    db.prepare(
      `INSERT INTO books (title, author, format, file_path, visibility, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run("测试书籍", "测试作者", "EPUB", "demo.epub", "RESTRICTED", ts, ts);

    const book = db.prepare("SELECT id FROM books WHERE title = ?").get("测试书籍") as {
      id: number;
    };

    db.prepare(
      `INSERT INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)`
    ).run(book.id, user.id, ts);

    db.prepare("DELETE FROM users WHERE id = ?").run(user.id);

    const remainingAccess = db
      .prepare("SELECT COUNT(*) as cnt FROM book_user_access WHERE user_id = ?")
      .get(user.id) as { cnt: number };
    expect(remainingAccess.cnt).toBe(0);
  });

  it("rolls back failed transactions cleanly", () => {
    const db = getDb(dbPath);
    const ts = new Date().toISOString();

    expect(() =>
      withTransaction(db, () => {
        db.prepare(
          `INSERT INTO categories (name, slug, sort_order, created_at) VALUES (?, ?, ?, ?)`
        ).run("科幻", "sci-fi", 1, ts);
        // Duplicate slug triggers UNIQUE constraint error
        db.prepare(
          `INSERT INTO categories (name, slug, sort_order, created_at) VALUES (?, ?, ?, ?)`
        ).run("科幻重复", "sci-fi", 2, ts);
      })
    ).toThrow();

    const count = db.prepare("SELECT COUNT(*) as cnt FROM categories").get() as {
      cnt: number;
    };
    expect(count.cnt).toBe(0);
  });
});
