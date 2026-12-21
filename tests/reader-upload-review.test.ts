import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDb, resetDbForPath } from "@/lib/db";
import { computeBufferHash } from "@/lib/import-scanner";
import {
  deleteBookRecord,
  getBookDetailForUser,
  getBookReaderPayload,
  getBookTxtChapter,
  getPendingPublishRequestCount,
  listBooksForUser,
  requestBookPublic,
  cancelBookPublicRequest,
  reviewBookPublicRequest,
  setBookVisibilityAndAccess,
  uploadReaderBook,
} from "@/lib/books";
import { canUserAccessBookById } from "@/lib/permissions";
import { listShelfForUser } from "@/lib/reading";
import type { UserRecord } from "@/lib/types";

describe("Reader shelf upload, SHA-256 deduplication, sharing & admin public review", () => {
  let tmpDir: string;
  let dbPath: string;
  let adminUser: UserRecord;
  let reader1: UserRecord;
  let reader2: UserRecord;
  let reader3: UserRecord;
  const createdBookIds: number[] = [];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-upload-review-"));
    dbPath = path.join(tmpDir, "test.db");
    const db = getDb(dbPath);
    const ts = new Date().toISOString();

    const insertUser = db.prepare(
      `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
    );

    const adminRes = insertUser.run(
      "admin_u",
      "管理员",
      "admin@local",
      "hash",
      "ADMIN",
      ts,
      ts
    );
    const r1Res = insertUser.run(
      "reader1_u",
      "读者一",
      "r1@local",
      "hash",
      "USER",
      ts,
      ts
    );
    const r2Res = insertUser.run(
      "reader2_u",
      "读者二",
      "r2@local",
      "hash",
      "USER",
      ts,
      ts
    );
    const r3Res = insertUser.run(
      "reader3_u",
      "读者三",
      "r3@local",
      "hash",
      "USER",
      ts,
      ts
    );

    const getUserById = db.prepare("SELECT * FROM users WHERE id = ?");
    adminUser = getUserById.get(Number(adminRes.lastInsertRowid)) as unknown as UserRecord;
    reader1 = getUserById.get(Number(r1Res.lastInsertRowid)) as unknown as UserRecord;
    reader2 = getUserById.get(Number(r2Res.lastInsertRowid)) as unknown as UserRecord;
    reader3 = getUserById.get(Number(r3Res.lastInsertRowid)) as unknown as UserRecord;
  });

  afterEach(() => {
    const db = getDb(dbPath);
    for (const id of createdBookIds.splice(0)) {
      try {
        deleteBookRecord(id, db);
      } catch {
        // ignore
      }
    }
    resetDbForPath(dbPath);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates private reader book, adds visibility user on SHA-256 match, enforces isolation, and supports admin public review", async () => {
    const db = getDb(dbPath);
    const bookBuffer = Buffer.from(
      "第一章 起点\n这是读者上传的专属测试电子书内容，仅用于验证哈希去重与公开审核流程。\n",
      "utf8"
    );

    // 1. reader1 uploads a brand-new book without requesting public
    const upload1 = await uploadReaderBook(
      {
        user: reader1,
        fileBuffer: bookBuffer,
        fileExt: "txt",
        format: "TXT",
        title: "专属手记：第一章",
        author: "读者一",
        tags: ["个人藏书"],
        requestPublic: false,
      },
      db
    );
    createdBookIds.push(upload1.book.id);

    expect(upload1.outcome).toBe("created");
    expect(upload1.book.visibility).toBe("RESTRICTED");
    expect(upload1.book.publishRequestStatus).toBe("NONE");
    expect(upload1.book.isOnShelf).toBe(true);
    expect(upload1.book.shelfStatus).toBe("WANT_TO_READ");

    // reader1 can access & read; reader2 and reader3 are blocked
    expect(canUserAccessBookById(reader1, upload1.book.id, db).allowed).toBe(true);
    expect((await getBookReaderPayload(reader1, upload1.book.id, db)).status).toBe("ok");
    expect(canUserAccessBookById(reader2, upload1.book.id, db).allowed).toBe(false);
    expect((await getBookReaderPayload(reader2, upload1.book.id, db)).status).toBe("forbidden");
    expect(canUserAccessBookById(reader3, upload1.book.id, db).allowed).toBe(false);
    expect(listShelfForUser(reader1, undefined, db).map((b) => b.id)).toContain(
      upload1.book.id
    );
    expect(listShelfForUser(reader2, undefined, db).map((b) => b.id)).not.toContain(
      upload1.book.id
    );

    // reader2 cannot request public for a book they cannot see
    expect(() => requestBookPublic(reader2, upload1.book.id, db)).toThrow(
      "您暂无权限操作此书"
    );

    // 2. reader2 uploads the exact same file -> SHA-256 matches non-public book -> adds reader2 as visible user
    const upload2 = await uploadReaderBook(
      {
        user: reader2,
        fileBuffer: bookBuffer,
        fileExt: "txt",
        format: "TXT",
        title: "读者二重命名（应命中同一本书）",
        requestPublic: false,
      },
      db
    );

    expect(upload2.outcome).toBe("linked_restricted");
    expect(upload2.addedVisibility).toBe(true);
    expect(upload2.book.id).toBe(upload1.book.id);
    expect(canUserAccessBookById(reader1, upload2.book.id, db).allowed).toBe(true);
    expect(canUserAccessBookById(reader2, upload2.book.id, db).allowed).toBe(true);
    expect(canUserAccessBookById(reader3, upload2.book.id, db).allowed).toBe(false);
    expect(listShelfForUser(reader2, undefined, db).map((b) => b.id)).toContain(
      upload1.book.id
    );

    // 3. reader2 uploads the same file again -> already_accessible, no duplicate
    const upload2Repeat = await uploadReaderBook(
      {
        user: reader2,
        fileBuffer: bookBuffer,
        fileExt: "txt",
        format: "TXT",
      },
      db
    );
    expect(upload2Repeat.outcome).toBe("already_accessible");
    expect(upload2Repeat.addedVisibility).toBe(false);
    expect(upload2Repeat.book.id).toBe(upload1.book.id);

    // 4. reader1 requests public, reader2 cannot cancel reader1's request, reader1 can cancel and re-request
    const requested = requestBookPublic(reader1, upload1.book.id, db);
    expect(requested.visibility).toBe("RESTRICTED");
    expect(requested.publishRequestStatus).toBe("PENDING");
    expect(getPendingPublishRequestCount(db)).toBe(1);

    expect(() => cancelBookPublicRequest(reader2, upload1.book.id, db)).toThrow(
      "只能撤回本人提交的公开申请"
    );

    const cancelled = cancelBookPublicRequest(reader1, upload1.book.id, db);
    expect(cancelled.publishRequestStatus).toBe("NONE");
    expect(getPendingPublishRequestCount(db)).toBe(0);

    // Re-request public
    requestBookPublic(reader1, upload1.book.id, db);
    expect(getPendingPublishRequestCount(db)).toBe(1);

    // Admin rejects -> remains non-public, still hidden from reader3
    const rejected = reviewBookPublicRequest(
      adminUser,
      upload1.book.id,
      "reject",
      "请补充简介后重新申请",
      db
    );
    expect(rejected.visibility).toBe("RESTRICTED");
    expect(rejected.publishRequestStatus).toBe("REJECTED");
    expect(rejected.publishReviewNote).toBe("请补充简介后重新申请");
    expect(canUserAccessBookById(reader3, upload1.book.id, db).allowed).toBe(false);

    // reader2 uploads same file with requestPublic: true -> adds reader2 visibility (already has) and re-opens review
    const reReq = await uploadReaderBook(
      {
        user: reader2,
        fileBuffer: bookBuffer,
        fileExt: "txt",
        format: "TXT",
        requestPublic: true,
      },
      db
    );
    expect(reReq.publicRequested).toBe(true);
    expect(reReq.book.publishRequestStatus).toBe("PENDING");
    expect(reReq.book.visibility).toBe("RESTRICTED");

    // Admin approves -> becomes PUBLIC, reader3 can now see and read it
    const approved = reviewBookPublicRequest(
      adminUser,
      upload1.book.id,
      "approve",
      "审核通过",
      db
    );
    expect(approved.visibility).toBe("PUBLIC");
    expect(approved.publishRequestStatus).toBe("APPROVED");
    expect(getPendingPublishRequestCount(db)).toBe(0);
    expect(canUserAccessBookById(reader3, upload1.book.id, db).allowed).toBe(true);
    expect((await getBookReaderPayload(reader3, upload1.book.id, db)).status).toBe("ok");

    // 5. reader3 uploads the same file after it is already PUBLIC -> existing_public, added to reader3's shelf
    const uploadPublicDup = await uploadReaderBook(
      {
        user: reader3,
        fileBuffer: bookBuffer,
        fileExt: "txt",
        format: "TXT",
      },
      db
    );
    expect(uploadPublicDup.outcome).toBe("existing_public");
    expect(uploadPublicDup.addedVisibility).toBe(false);
    expect(uploadPublicDup.book.id).toBe(upload1.book.id);
    expect(listShelfForUser(reader3, undefined, db).map((b) => b.id)).toContain(
      upload1.book.id
    );
  });

  it("upgrades PRIVATE book to RESTRICTED and adds uploader as visible user on SHA-256 match", async () => {
    const db = getDb(dbPath);
    const secretBuf = Buffer.from("绝密内部文档正文内容，仅管理员初始可见。", "utf8");
    const secretHash = computeBufferHash(secretBuf);

    const created = await uploadReaderBook(
      {
        user: adminUser,
        fileBuffer: secretBuf,
        fileExt: "txt",
        format: "TXT",
        title: "管理员私有文档",
      },
      db
    );
    createdBookIds.push(created.book.id);

    // Admin sets visibility to PRIVATE
    setBookVisibilityAndAccess(created.book.id, "PRIVATE", [], db);
    expect(canUserAccessBookById(reader1, created.book.id, db).allowed).toBe(false);
    expect(canUserAccessBookById(reader2, created.book.id, db).allowed).toBe(false);

    // reader1 uploads exact same file -> hash matches PRIVATE book -> becomes RESTRICTED with reader1 visible
    const linked = await uploadReaderBook(
      {
        user: reader1,
        fileBuffer: secretBuf,
        fileExt: "txt",
        format: "TXT",
        requestPublic: true,
      },
      db
    );
    expect(linked.outcome).toBe("linked_restricted");
    expect(linked.book.id).toBe(created.book.id);
    const adminDetail = getBookDetailForUser(adminUser, linked.book.id, db);
    expect(adminDetail.status).toBe("ok");
    if (adminDetail.status === "ok") {
      expect(adminDetail.book.fileHash).toBe(secretHash);
    }
    expect(linked.book.fileHash).toBeUndefined();
    expect(linked.book.visibility).toBe("RESTRICTED");
    expect(linked.book.publishRequestStatus).toBe("PENDING");
    expect(canUserAccessBookById(reader1, created.book.id, db).allowed).toBe(true);
    expect(canUserAccessBookById(reader2, created.book.id, db).allowed).toBe(false);
    expect(getBookDetailForUser(reader1, created.book.id, db).status).toBe("ok");
    expect(listBooksForUser(reader1, {}, db).books.map((b) => b.id)).toContain(
      created.book.id
    );
    expect(listBooksForUser(reader2, {}, db).books.map((b) => b.id)).not.toContain(
      created.book.id
    );
  });

  it("loads large TXT books lazily chapter-by-chapter with strict permission checks", async () => {
    const db = getDb(dbPath);
    const chunkBody = "测试正文句子，用于验证大体积TXT按需分片加载。".repeat(300);
    const hugeTxt = [
      "第一章 初入江湖",
      chunkBody,
      "第二章 密室风云",
      `${chunkBody} 唯一第二章标识词`,
      "第三章 终局之战",
      `${chunkBody} 唯一第三章标识词`,
    ].join("\n\n");

    const uploaded = await uploadReaderBook(
      {
        user: reader1,
        fileBuffer: Buffer.from(hugeTxt, "utf8"),
        fileExt: "txt",
        format: "TXT",
        title: "大体积分片TXT测试",
      },
      db
    );
    createdBookIds.push(uploaded.book.id);

    // Reader1 payload returns ONLY 1 chapter lazily with full TOC
    const payload = await getBookReaderPayload(reader1, uploaded.book.id, db);
    expect(payload.status).toBe("ok");
    if (payload.status === "ok") {
      expect(payload.content.lazyChapters).toBe(true);
      expect(payload.content.toc.length).toBeGreaterThanOrEqual(3);
      expect(payload.content.chapters).toHaveLength(1);
      expect(payload.content.chapters[0].index).toBe(0);
    }

    // On-demand chapter fetch succeeds for reader1 and fails for reader2
    const ch1 = getBookTxtChapter(reader1, uploaded.book.id, 1, db);
    expect(ch1.status).toBe("ok");
    if (ch1.status === "ok") {
      expect(ch1.chapter.title).toContain("第二章");
      expect(ch1.chapter.html).toContain("唯一第二章标识词");
    }

    expect(getBookTxtChapter(reader2, uploaded.book.id, 1, db).status).toBe(
      "forbidden"
    );
    expect(
      getBookTxtChapter(reader1, uploaded.book.id, 9999, db).status
    ).toBe("invalid_index");
  });
});
