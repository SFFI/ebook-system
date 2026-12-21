import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb, resetDbForPath } from "../lib/db";
import { hashPassword } from "../lib/auth";
import { saveBookBuffer } from "../lib/storage";
import {
  createCategory,
  deleteCategory,
  getDescendantCategoryIds,
  listCategoriesForUser,
  updateCategory,
} from "../lib/categories";
import { createSeries, deleteSeries, listSeriesForUser, updateSeries, addBooksToSeriesInOrder } from "../lib/series";
import {
  clearBookContentCache,
  createBookRecord,
  deleteBookRecord,
  getBookDetailForUser,
  getBookFileForUser,
  getBookReaderPayload,
  getBookTxtChapter,
  listBooksForUser,
  setBookVisibilityAndAccess,
  updateBookRecord,
  batchUpdateBooks,
} from "../lib/books";
import {
  createReadingNote,
  deleteReadingNote,
  listNotesForUser,
  listProgressForUser,
  listShelfForUser,
  removeFromShelf,
  updateReadingNote,
  updateShelfStatus,
  upsertReadingProgress,
  upsertShelfItem,
} from "../lib/reading";
import { setUserBookAccessBatch } from "../lib/permissions";
import type { UserRecord } from "../lib/types";

describe("T4 Business Services & Permission Isolation Integration", () => {
  let tmpDir: string;
  let dbPath: string;
  let adminUser: UserRecord;
  let reader1: UserRecord;
  let reader2: UserRecord;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-t4-"));
    dbPath = path.join(tmpDir, "t4.db");
    process.env.DATABASE_PATH = dbPath;

    // Trigger schema init on isolated DB
    const db = getDb(dbPath);
    const ts = new Date().toISOString();

    const insertUser = db.prepare(
      `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const hash = hashPassword("secret123");
    const aRes = insertUser.run("admin_t4", "管理员", "a@t4.local", hash, "ADMIN", "ACTIVE", ts, ts);
    const r1Res = insertUser.run("r1_t4", "读者一", "r1@t4.local", hash, "USER", "ACTIVE", ts, ts);
    const r2Res = insertUser.run("r2_t4", "读者二", "r2@t4.local", hash, "USER", "ACTIVE", ts, ts);

    adminUser = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(aRes.lastInsertRowid)) as unknown as UserRecord;
    reader1 = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(r1Res.lastInsertRowid)) as unknown as UserRecord;
    reader2 = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(r2Res.lastInsertRowid)) as unknown as UserRecord;
  });

  afterAll(() => {
    clearBookContentCache();
    resetDbForPath(dbPath);
    delete process.env.DATABASE_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("enforces hierarchical categories and prevents circular parent assignments", () => {
    const root = createCategory({ name: "科技文学", sortOrder: 1 });
    const child = createCategory({ name: "硬科幻", parentId: root.id, sortOrder: 1 });
    const grandChild = createCategory({ name: "赛博朋克", parentId: child.id, sortOrder: 1 });

    expect(getDescendantCategoryIds(root.id)).toEqual(
      expect.arrayContaining([root.id, child.id, grandChild.id])
    );

    // Cycle checks: self, direct child, and grandchild must all fail
    expect(() => updateCategory(root.id, { parentId: root.id })).toThrow(/自身/);
    expect(() => updateCategory(root.id, { parentId: child.id })).toThrow(/子分类/);
    expect(() => updateCategory(root.id, { parentId: grandChild.id })).toThrow(/子分类/);

    const { tree } = listCategoriesForUser(adminUser);
    const rootNode = tree.find((n) => n.id === root.id);
    expect(rootNode?.children[0]?.id).toBe(child.id);
    expect(rootNode?.children[0]?.children[0]?.id).toBe(grandChild.id);

    // Deleting child promotes grandChild to root and detaches cleanly
    deleteCategory(child.id);
    const after = listCategoriesForUser(adminUser);
    expect(after.flat.find((c) => c.id === grandChild.id)?.parentId).toBeNull();
  });

  it("enforces strict book visibility across list, detail, reader content, file stream, shelf, progress, and notes", async () => {
    const db = getDb(dbPath);

    const sciFiCat = createCategory({ name: "科幻测试" }, db);
    const series = createSeries({ title: "深空三部曲", publisher: "星海社" }, db);

    // Create dummy files in data/books via storage helper
    const f1 = saveBookBuffer(Buffer.from("# 公开 Markdown 书\n\n这是公开内容。", "utf8"), "md");
    const f2 = saveBookBuffer(Buffer.from("第一章 密信\n这是仅读者一可见的小说内容。\n\n第二章 尾声\n秘密航线。", "utf8"), "txt");
    const f3 = saveBookBuffer(Buffer.from("# 内部机密\n\n禁止普通用户访问。", "utf8"), "md");

    const bookPublic = createBookRecord(
      {
        title: "公开架构指南",
        author: "张工",
        rating: 9.2,
        publisher: "电子工业出版社",
        publishDate: "2024-01-01",
        isbn: "9787121000001",
        format: "MD",
        tags: ["架构", "分布式"],
        categoryId: sciFiCat.id,
        seriesId: series.id,
        seriesOrder: 1,
        filePath: f1.relativePath,
        fileSize: f1.fileSize,
        visibility: "PUBLIC",
        uploadedBy: adminUser.id,
      },
      db
    );

    const bookRestricted = createBookRecord(
      {
        title: "读者一专属笔记",
        author: "李密",
        rating: 8.8,
        publisher: "新星出版社",
        publishDate: "2024-05-01",
        isbn: "9787121000002",
        format: "TXT",
        tags: ["专属"],
        categoryId: sciFiCat.id,
        seriesId: series.id,
        seriesOrder: 2,
        filePath: f2.relativePath,
        fileSize: f2.fileSize,
        visibility: "RESTRICTED",
        allowedUserIds: [reader1.id],
        uploadedBy: adminUser.id,
      },
      db
    );

    const bookPrivate = createBookRecord(
      {
        title: "管理层内参",
        author: "总编",
        rating: 8.0,
        format: "MD",
        filePath: f3.relativePath,
        fileSize: f3.fileSize,
        visibility: "PRIVATE",
        uploadedBy: adminUser.id,
      },
      db
    );

    // Verify visibility isolation in listBooksForUser (and filePath is admin-only)
    const adminBooks = listBooksForUser(adminUser, {}, db).books;
    const r1Books = listBooksForUser(reader1, {}, db).books;
    const r2Books = listBooksForUser(reader2, {}, db).books;

    expect(adminBooks.every((b) => b.filePath?.startsWith("data/books/"))).toBe(true);
    expect(r1Books.every((b) => b.filePath === undefined)).toBe(true);

    expect(adminBooks.map((b) => b.id)).toEqual(
      expect.arrayContaining([bookPublic.id, bookRestricted.id, bookPrivate.id])
    );
    expect(r1Books.map((b) => b.id)).toEqual(
      expect.arrayContaining([bookPublic.id, bookRestricted.id])
    );
    expect(r1Books.map((b) => b.id)).not.toContain(bookPrivate.id);

    expect(r2Books.map((b) => b.id)).toContain(bookPublic.id);
    expect(r2Books.map((b) => b.id)).not.toContain(bookRestricted.id);
    expect(r2Books.map((b) => b.id)).not.toContain(bookPrivate.id);

    // Verify series volumes respect user visibility
    const r1Series = listSeriesForUser(reader1, db).find((s) => s.id === series.id)!;
    const r2Series = listSeriesForUser(reader2, db).find((s) => s.id === series.id)!;
    expect(r1Series.bookCount).toBe(2);
    expect(r2Series.bookCount).toBe(1);

    // Verify reader content & file download block unauthorized access
    const r1ReadRestricted = await getBookReaderPayload(reader1, bookRestricted.id, db);
    expect(r1ReadRestricted.status).toBe("ok");
    if (r1ReadRestricted.status === "ok") {
      expect(r1ReadRestricted.content.lazyChapters).toBe(true);
      expect(r1ReadRestricted.content.toc.length).toBe(2);
      expect(r1ReadRestricted.content.chapters.length).toBe(1);
    }
    const r1Chapter1 = getBookTxtChapter(reader1, bookRestricted.id, 1, db);
    expect(r1Chapter1.status).toBe("ok");
    expect(getBookTxtChapter(reader2, bookRestricted.id, 1, db).status).toBe("forbidden");

    const r2ReadRestricted = await getBookReaderPayload(reader2, bookRestricted.id, db);
    expect(r2ReadRestricted.status).toBe("forbidden");

    const r2FileRestricted = getBookFileForUser(reader2, bookRestricted.id, db);
    expect(r2FileRestricted.status).toBe("forbidden");

    const r2DetailPrivate = getBookDetailForUser(reader2, bookPrivate.id, db);
    expect(r2DetailPrivate.status).toBe("forbidden");

    // Verify shelf, progress, notes reject unauthorized user & allow authorized user
    expect(upsertShelfItem(reader2, bookRestricted.id, "WANT_TO_READ", db).status).toBe("forbidden");
    expect(upsertReadingProgress(reader2, bookRestricted.id, 50, {}, db).status).toBe("forbidden");
    expect(
      createReadingNote(reader2, { bookId: bookRestricted.id, content: "偷看笔记" }, db).status
    ).toBe("forbidden");

    // Authorized shelf + auto-promote progress + note CRUD & ownership isolation
    const shelfRes = upsertShelfItem(reader1, bookRestricted.id, "WANT_TO_READ", db);
    expect(shelfRes.status).toBe("ok");

    const progRes = upsertReadingProgress(
      reader1,
      bookRestricted.id,
      42,
      { chapterIndex: 1, lastChapterTitle: "第二章 尾声" },
      db
    );
    expect(progRes.status).toBe("ok");
    // Shelf item should automatically promote WANT_TO_READ -> READING
    const r1Shelf = listShelfForUser(reader1, undefined, db);
    expect(r1Shelf.find((b) => b.id === bookRestricted.id)?.shelfStatus).toBe("READING");

    // Mark finished
    const finishedRes = updateShelfStatus(reader1, bookRestricted.id, "FINISHED", db);
    expect(finishedRes.status).toBe("ok");
    expect(listShelfForUser(reader1, "FINISHED", db)).toHaveLength(1);

    // Notes CRUD + cross-user ownership check
    const noteRes = createReadingNote(
      reader1,
      {
        bookId: bookRestricted.id,
        type: "HIGHLIGHT",
        selectedText: "秘密航线",
        content: "关键线索",
        color: "GREEN",
      },
      db
    );
    expect(noteRes.status).toBe("ok");

    // Test bidirectional batch access control: grant reader2 access, then verify access, then revoke
    setUserBookAccessBatch(reader2.id, [bookRestricted.id], [], db);
    expect(listBooksForUser(reader2, {}, db).books.map((b) => b.id)).toContain(bookRestricted.id);

    const r2NoteBeforeRevoke = createReadingNote(
      reader2,
      {
        bookId: bookRestricted.id,
        type: "NOTE",
        content: "读者二在撤销前写的笔记",
        color: "BLUE",
      },
      db
    );
    expect(r2NoteBeforeRevoke.status).toBe("ok");

    // Revoke access -> disappears from reader2's list, shelf, AND notes; mutations blocked with forbidden
    expect(upsertShelfItem(reader2, bookRestricted.id, "READING", db).status).toBe("ok");
    expect(listShelfForUser(reader2, undefined, db)).toHaveLength(1);
    expect(listNotesForUser(reader2, { bookId: bookRestricted.id }, db)).toHaveLength(1);

    setBookVisibilityAndAccess(bookRestricted.id, "RESTRICTED", [reader1.id], db);
    expect(listBooksForUser(reader2, {}, db).books.map((b) => b.id)).not.toContain(bookRestricted.id);
    expect(listShelfForUser(reader2, undefined, db)).toHaveLength(0);
    expect(listNotesForUser(reader2, { bookId: bookRestricted.id }, db)).toHaveLength(0);
    expect(updateShelfStatus(reader2, bookRestricted.id, "FINISHED", db).status).toBe("forbidden");
    expect(removeFromShelf(reader2, bookRestricted.id, db)).toBe("forbidden");
    if (r2NoteBeforeRevoke.status === "ok") {
      expect(
        updateReadingNote(reader2, r2NoteBeforeRevoke.note.id, { content: "撤销后越权修改" }, db).status
      ).toBe("forbidden");
    }

    // Series hides hidden totalBookCount from non-admin users
    const r1SeriesAfter = listSeriesForUser(reader1, db).find((s) => s.id === series.id)!;
    const r2SeriesAfter = listSeriesForUser(reader2, db).find((s) => s.id === series.id)!;
    expect(r1SeriesAfter.bookCount).toBe(2);
    expect(r1SeriesAfter.totalBookCount).toBe(2);
    expect(r2SeriesAfter.bookCount).toBe(1);
    expect(r2SeriesAfter.totalBookCount).toBe(1);

    if (noteRes.status === "ok") {
      expect(
        updateReadingNote(reader2, noteRes.note.id, { content: "越权修改" }, db).status
      ).toBe("not_found");
      expect(deleteReadingNote(reader2, noteRes.note.id, db)).toBe(false);
      const updatedR1 = updateReadingNote(reader1, noteRes.note.id, { content: "已复核" }, db);
      expect(updatedR1.status).toBe("ok");
      if (updatedR1.status === "ok") {
        expect(updatedR1.note.bookPublicId).toBe(bookRestricted.publicId);
      }
      if (updatedR1.status === "ok") {
        expect(updatedR1.note.content).toBe("已复核");
      }
      expect(listNotesForUser(reader1, { bookId: bookRestricted.id }, db)).toHaveLength(1);
    }

    expect(listProgressForUser(reader1, db).length).toBeGreaterThanOrEqual(1);

    // Test batch ordered volume assignment (order matches input sequence)
    const extraA = saveBookBuffer(Buffer.from("# A\n正文A", "utf8"), "md");
    const extraB = saveBookBuffer(Buffer.from("# B\n正文B", "utf8"), "md");
    const bookA = createBookRecord(
      {
        title: "深空三部曲·第三部",
        author: "张工",
        format: "MD",
        filePath: extraA.relativePath,
        fileSize: extraA.fileSize,
        visibility: "PUBLIC",
        uploadedBy: adminUser.id,
      },
      db
    );
    const bookB = createBookRecord(
      {
        title: "深空三部曲·外传",
        author: "张工",
        format: "MD",
        filePath: extraB.relativePath,
        fileSize: extraB.fileSize,
        visibility: "PUBLIC",
        uploadedBy: adminUser.id,
      },
      db
    );
    // Assign bookB as vol 3 and bookA as vol 4 in one call
    const batchCount = addBooksToSeriesInOrder(
      series.id,
      [
        { bookId: bookB.id, seriesOrder: 3 },
        { bookId: bookA.id, seriesOrder: 4 },
      ],
      db
    );
    expect(batchCount).toBe(2);
    const orderedVolumes = listBooksForUser(
      adminUser,
      { seriesId: series.id, sort: "seriesOrder" },
      db
    ).books;
    expect(orderedVolumes.map((b) => [b.title, b.seriesOrder])).toEqual([
      ["公开架构指南", 1],
      ["读者一专属笔记", 2],
      ["深空三部曲·外传", 3],
      ["深空三部曲·第三部", 4],
    ]);

    // Test batchUpdateBooks: bulk update author, publisher, series sequential order, and tag append
    const origTagsA = listBooksForUser(adminUser, {}, db).books.find(
      (b) => b.id === bookA.id
    )!.tags;
    const batchUpdated = batchUpdateBooks(
      [bookA.id, bookB.id],
      {
        author: "刘批量",
        publisher: "合集出版社",
        series: { seriesId: series.id, startOrder: 5 },
        tags: { mode: "append", values: ["批量修订", "精选"] },
      },
      db
    );
    expect(batchUpdated).toBe(2);
    const afterBatch = listBooksForUser(
      adminUser,
      { seriesId: series.id, sort: "seriesOrder" },
      db
    ).books;
    const updatedBookA = afterBatch.find((b) => b.id === bookA.id)!;
    const updatedBookB = afterBatch.find((b) => b.id === bookB.id)!;
    expect(updatedBookA.author).toBe("刘批量");
    expect(updatedBookA.publisher).toBe("合集出版社");
    expect(updatedBookA.seriesOrder).toBe(5);
    expect(updatedBookA.tags).toEqual(
      expect.arrayContaining([...origTagsA, "批量修订", "精选"])
    );
    expect(updatedBookB.seriesOrder).toBe(6);
    expect(updatedBookB.tags).toEqual(
      expect.arrayContaining(["批量修订", "精选"])
    );

    // Test batchUpdateBooks tag replace, clear, and empty append validation
    batchUpdateBooks(
      [bookA.id, bookB.id],
      { tags: { mode: "replace", values: ["统一替换标签"] } },
      db
    );
    expect(
      listBooksForUser(adminUser, {}, db).books.find((b) => b.id === bookA.id)!.tags
    ).toEqual(["统一替换标签"]);
    expect(
      listBooksForUser(adminUser, {}, db).books.find((b) => b.id === bookB.id)!.tags
    ).toEqual(["统一替换标签"]);

    expect(() =>
      batchUpdateBooks(
        [bookA.id],
        { tags: { mode: "append", values: [] } },
        db
      )
    ).toThrow("请至少输入一个需要追加的标签");

    batchUpdateBooks(
      [bookB.id],
      { tags: { mode: "clear", values: [] } },
      db
    );
    expect(
      listBooksForUser(adminUser, {}, db).books.find((b) => b.id === bookB.id)!.tags
    ).toEqual([]);

    // Cleanup book files created in this test
    expect(removeFromShelf(reader1, bookRestricted.id, db)).toBe("removed");
    deleteBookRecord(bookPublic.id, db);
    deleteBookRecord(bookRestricted.id, db);
    deleteBookRecord(bookPrivate.id, db);
    deleteBookRecord(bookA.id, db);
    deleteBookRecord(bookB.id, db);
    updateSeries(series.id, { title: "深空三部曲（修订）" }, db);
    deleteSeries(series.id, db);
  });
});
