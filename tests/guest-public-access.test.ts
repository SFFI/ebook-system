import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, initSchema, resetDbForPath } from "@/lib/db";
import {
  createBookRecord,
  deleteBookRecord,
  uploadReaderBook,
} from "@/lib/books";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { listCategoriesForUser } from "@/lib/categories";
import { listSeriesForUser } from "@/lib/series";
import {
  listNotesForUser,
  listProgressForUser,
  listShelfForUser,
} from "@/lib/reading";
import type { UserRecord } from "@/lib/types";
import { GET as booksGet } from "@/app/api/books/route";
import { GET as bookDetailGet } from "@/app/api/books/[id]/route";
import { GET as bookContentGet } from "@/app/api/books/[id]/content/route";
import { GET as bookChapterGet } from "@/app/api/books/[id]/chapter/route";
import { GET as bookFileGet } from "@/app/api/books/[id]/file/route";
import { POST as bookRequestPublicPost } from "@/app/api/books/[id]/request-public/route";
import { GET as seriesGet } from "@/app/api/series/route";
import { GET as seriesDetailGet } from "@/app/api/series/[id]/route";
import { GET as categoriesGet } from "@/app/api/categories/route";
import { GET as progressGet, POST as progressPost } from "@/app/api/progress/route";
import { GET as notesGet, POST as notesPost } from "@/app/api/notes/route";
import { GET as shelfGet, POST as shelfPost } from "@/app/api/shelf/route";
import { GET as meGet } from "@/app/api/auth/me/route";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("Guest public reading & UUID route isolation", () => {
  let tmpDir: string;
  let dbPath: string;
  let prevDbEnv: string | undefined;
  let adminUser: UserRecord;
  let readerUser: UserRecord;
  let publicBook: ReturnType<typeof createBookRecord>;
  let restrictedBook: ReturnType<typeof createBookRecord>;
  let privateSeriesId: number;
  let publicSeriesId: number;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-guest-public-"));
    dbPath = path.join(tmpDir, "guest.db");
    prevDbEnv = process.env.DATABASE_PATH;
    process.env.DATABASE_PATH = dbPath;

    const db = getDb(dbPath);
    const ts = new Date().toISOString();

    const insUser = db.prepare(
      `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
    );
    const aId = Number(
      insUser.run("admin", "系统管理员", null, "h", "ADMIN", ts, ts).lastInsertRowid
    );
    const rId = Number(
      insUser.run("reader1", "读者一", null, "h", "USER", ts, ts).lastInsertRowid
    );
    adminUser = db.prepare("SELECT * FROM users WHERE id = ?").get(aId) as unknown as UserRecord;
    readerUser = db.prepare("SELECT * FROM users WHERE id = ?").get(rId) as unknown as UserRecord;

    // One category + series for public books, one for restricted-only books
    const pubCatId = Number(
      db
        .prepare("INSERT INTO categories (name, slug, sort_order, created_at) VALUES (?, ?, 1, ?)")
        .run("公开分类", "public-cat", ts).lastInsertRowid
    );
    const privCatId = Number(
      db
        .prepare("INSERT INTO categories (name, slug, sort_order, created_at) VALUES (?, ?, 2, ?)")
        .run("受限分类", "restricted-cat", ts).lastInsertRowid
    );
    publicSeriesId = Number(
      db
        .prepare(
          "INSERT INTO series (title, slug, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
        )
        .run("公开三部曲", "pub-series", "公开内容", ts, ts).lastInsertRowid
    );
    privateSeriesId = Number(
      db
        .prepare(
          "INSERT INTO series (title, slug, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
        )
        .run("非公开密卷系列", "priv-series", "仅限授权", ts, ts).lastInsertRowid
    );

    // Upload a multi-chapter public TXT and a restricted TXT
    const pubRes = await uploadReaderBook(
      {
        user: adminUser,
        fileBuffer: Buffer.from("第一章 公开启程\n欢迎免登录阅读第一章。\n\n第二章 公开远航\n欢迎免登录阅读第二章。\n", "utf8"),
        fileExt: "txt",
        format: "TXT",
        title: "公开免登录测试书",
        requestPublic: false,
      },
      db
    );
    db.prepare(
      "UPDATE books SET visibility = 'PUBLIC', category_id = ?, series_id = ?, series_order = 1 WHERE id = ?"
    ).run(pubCatId, publicSeriesId, pubRes.book.id);
    publicBook = { ...pubRes.book, visibility: "PUBLIC", categoryId: pubCatId, seriesId: publicSeriesId };

    const privRes = await uploadReaderBook(
      {
        user: readerUser,
        fileBuffer: Buffer.from("第一章 绝密手稿\n仅授权读者可见，严禁泄露。\n", "utf8"),
        fileExt: "txt",
        format: "TXT",
        title: "绝密受限书籍",
        requestPublic: false,
      },
      db
    );
    db.prepare(
      "UPDATE books SET category_id = ?, series_id = ?, series_order = 1 WHERE id = ?"
    ).run(privCatId, privateSeriesId, privRes.book.id);
    restrictedBook = { ...privRes.book, categoryId: privCatId, seriesId: privateSeriesId };
  });

  afterEach(() => {
    const db = getDb(dbPath);
    try {
      deleteBookRecord(publicBook.id, db);
    } catch {
      // ignore
    }
    try {
      deleteBookRecord(restrictedBook.id, db);
    } catch {
      // ignore
    }
    if (prevDbEnv === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = prevDbEnv;
    }
    resetDbForPath(dbPath);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("generates valid UUID publicId for all books and exposes only PUBLIC resources to unauthenticated guests", async () => {
    expect(publicBook.publicId).toMatch(UUID_REGEX);
    expect(restrictedBook.publicId).toMatch(UUID_REGEX);
    expect(publicBook.publicId).not.toBe(restrictedBook.publicId);

    // 1. GET /api/books -> only publicBook, no sensitive admin fields
    const listRes = await booksGet(new Request("http://localhost/api/books"));
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      books: Array<{ id: number; publicId: string; title: string; filePath?: string; fileHash?: string }>;
    };
    expect(listJson.books).toHaveLength(1);
    expect(listJson.books[0].publicId).toBe(publicBook.publicId);
    expect(listJson.books[0].title).toBe("公开免登录测试书");
    expect(listJson.books[0].filePath).toBeUndefined();
    expect(listJson.books[0].fileHash).toBeUndefined();

    // 2. GET /api/categories & /api/series -> only public ones visible
    const catRes = await categoriesGet(new Request("http://localhost/api/categories"));
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as { flat: Array<{ name: string; bookCount: number }> };
    expect(catJson.flat.map((c) => c.name)).toEqual(["公开分类"]);
    expect(catJson.flat[0].bookCount).toBe(1);

    const serRes = await seriesGet(new Request("http://localhost/api/series"));
    expect(serRes.status).toBe(200);
    const serJson = (await serRes.json()) as { series: Array<{ id: number; title: string }> };
    expect(serJson.series.map((s) => s.title)).toEqual(["公开三部曲"]);

    // Public series detail -> 200; non-public-only series detail -> 401
    const pubSerDetail = await seriesDetailGet(
      new Request(`http://localhost/api/series/${publicSeriesId}`),
      { params: Promise.resolve({ id: String(publicSeriesId) }) }
    );
    expect(pubSerDetail.status).toBe(200);

    const privSerDetail = await seriesDetailGet(
      new Request(`http://localhost/api/series/${privateSeriesId}`),
      { params: Promise.resolve({ id: String(privateSeriesId) }) }
    );
    expect(privSerDetail.status).toBe(401);

    // 3. PUBLIC book detail, content, TXT chapter, and file -> 200 by UUID
    const detailRes = await bookDetailGet(
      new Request(`http://localhost/api/books/${publicBook.publicId}`),
      { params: Promise.resolve({ id: publicBook.publicId }) }
    );
    expect(detailRes.status).toBe(200);

    const contentRes = await bookContentGet(
      new Request(`http://localhost/api/books/${publicBook.publicId}/content`),
      { params: Promise.resolve({ id: publicBook.publicId }) }
    );
    expect(contentRes.status).toBe(200);

    const chRes = await bookChapterGet(
      new Request(`http://localhost/api/books/${publicBook.publicId}/chapter?index=1`),
      { params: Promise.resolve({ id: publicBook.publicId }) }
    );
    expect(chRes.status).toBe(200);
    const chJson = (await chRes.json()) as { chapter: { html: string } };
    expect(chJson.chapter.html).toContain("第二章");

    const fileRes = await bookFileGet(
      new Request(`http://localhost/api/books/${publicBook.publicId}/file`),
      { params: Promise.resolve({ id: publicBook.publicId }) }
    );
    expect(fileRes.status).toBe(200);

    // 4. Non-public book by UUID -> 401 Unauthorized (guest) without leaking content
    const privDetail = await bookDetailGet(
      new Request(`http://localhost/api/books/${restrictedBook.publicId}`),
      { params: Promise.resolve({ id: restrictedBook.publicId }) }
    );
    expect(privDetail.status).toBe(401);
    expect(JSON.stringify(await privDetail.json())).not.toContain("绝密");

    const privContent = await bookContentGet(
      new Request(`http://localhost/api/books/${restrictedBook.publicId}/content`),
      { params: Promise.resolve({ id: restrictedBook.publicId }) }
    );
    expect(privContent.status).toBe(401);

    const privChapter = await bookChapterGet(
      new Request(`http://localhost/api/books/${restrictedBook.publicId}/chapter?index=0`),
      { params: Promise.resolve({ id: restrictedBook.publicId }) }
    );
    expect(privChapter.status).toBe(401);

    const privFile = await bookFileGet(
      new Request(`http://localhost/api/books/${restrictedBook.publicId}/file`),
      { params: Promise.resolve({ id: restrictedBook.publicId }) }
    );
    expect(privFile.status).toBe(401);

    // 5. Sequential numeric IDs are strictly rejected with 404 even for public or restricted books
    for (const numericKey of [String(publicBook.id), String(restrictedBook.id)]) {
      const numDetail = await bookDetailGet(
        new Request(`http://localhost/api/books/${numericKey}`),
        { params: Promise.resolve({ id: numericKey }) }
      );
      expect(numDetail.status).toBe(404);

      const numContent = await bookContentGet(
        new Request(`http://localhost/api/books/${numericKey}/content`),
        { params: Promise.resolve({ id: numericKey }) }
      );
      expect(numContent.status).toBe(404);

      const numChapter = await bookChapterGet(
        new Request(`http://localhost/api/books/${numericKey}/chapter?index=0`),
        { params: Promise.resolve({ id: numericKey }) }
      );
      expect(numChapter.status).toBe(404);

      const numFile = await bookFileGet(
        new Request(`http://localhost/api/books/${numericKey}/file`),
        { params: Promise.resolve({ id: numericKey }) }
      );
      expect(numFile.status).toBe(404);
    }
  });

  it("rejects all personal data & write APIs with 401 for unauthenticated guests", async () => {
    const reqJson = (url: string, method: string, data: unknown) =>
      new Request(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });

    expect((await meGet(new Request("http://localhost/api/auth/me"))).status).toBe(401);
    expect((await shelfGet(new Request("http://localhost/api/shelf"))).status).toBe(401);
    expect(
      (
        await shelfPost(
          reqJson("http://localhost/api/shelf", "POST", { bookId: publicBook.id })
        )
      ).status
    ).toBe(401);
    expect((await progressGet(new Request("http://localhost/api/progress"))).status).toBe(401);
    expect(
      (
        await progressPost(
          reqJson("http://localhost/api/progress", "POST", {
            bookId: publicBook.id,
            progressPercent: 50,
          })
        )
      ).status
    ).toBe(401);
    expect((await notesGet(new Request("http://localhost/api/notes"))).status).toBe(401);
    expect(
      (
        await notesPost(
          reqJson("http://localhost/api/notes", "POST", {
            bookId: publicBook.id,
            content: "访客不应可写笔记",
          })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await bookRequestPublicPost(
          reqJson(`http://localhost/api/books/${publicBook.publicId}/request-public`, "POST", {}),
          { params: Promise.resolve({ id: publicBook.publicId }) }
        )
      ).status
    ).toBe(401);

    // Defense-in-depth: PUBLIC_READER_ACTOR helpers return empty personal data
    const db = getDb(dbPath);
    expect(listShelfForUser(PUBLIC_READER_ACTOR, undefined, db)).toEqual([]);
    expect(listProgressForUser(PUBLIC_READER_ACTOR, db)).toEqual([]);
    expect(listNotesForUser(PUBLIC_READER_ACTOR, undefined, db)).toEqual([]);
    expect(listCategoriesForUser(PUBLIC_READER_ACTOR, db).flat).toHaveLength(1);
    expect(listSeriesForUser(PUBLIC_READER_ACTOR, db)).toHaveLength(1);
  });

  it("lazily backfills missing public_id UUIDs on existing books during schema initialization", () => {
    const db = getDb(dbPath);
    const ts = new Date().toISOString();
    const res = db
      .prepare(
        `INSERT INTO books (public_id, title, author, format, file_path, visibility, created_at, updated_at)
         VALUES (NULL, ?, ?, 'TXT', 'legacy.txt', 'PUBLIC', ?, ?)`
      )
      .run("旧库无UUID测试书", "未知作者", ts, ts);
    const legacyId = Number(res.lastInsertRowid);

    initSchema(db);
    const row = db
      .prepare("SELECT public_id FROM books WHERE id = ?")
      .get(legacyId) as { public_id: string };
    expect(row.public_id).toMatch(UUID_REGEX);
    expect(crypto.randomUUID()).not.toBe(row.public_id);

    deleteBookRecord(legacyId, db);
  });
});
