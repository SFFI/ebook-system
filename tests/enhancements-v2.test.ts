import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, initSchema, resetDbForPath } from "@/lib/db";
import { SESSION_COOKIE_NAME, createSession } from "@/lib/auth";
import {
  claimBookShareForUser,
  deleteBookRecord,
  getBookDetailForUser,
  getOrCreateBookShareToken,
  uploadReaderBook,
} from "@/lib/books";
import {
  DEFAULT_SERVER_SCAN_DIR,
  getServerScanDirectory,
  setServerScanDirectory,
} from "@/lib/settings";
import {
  fetchAndStoreRemoteCover,
  parseDoubanSubjectHtml,
  searchExternalBookMetadata,
  type FetchLike,
} from "@/lib/book-metadata";
import { parseAzw3Buffer, parseEbookBuffer } from "@/lib/parsers";
import { inferFormatFromFilename } from "@/lib/storage";
import type { UserRecord } from "@/lib/types";
import {
  GET as settingsGet,
  PATCH as settingsPatch,
} from "@/app/api/admin/settings/route";
import { GET as metaSearchGet } from "@/app/api/metadata/search/route";
import { POST as metaCoverPost } from "@/app/api/metadata/fetch-cover/route";
import { GET as shareGet, POST as sharePost } from "@/app/api/books/[id]/share/route";
import { POST as shareClaimPost } from "@/app/api/books/share/claim/route";

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082",
  "hex"
);

function buildSyntheticAzw3Buffer(): Buffer {
  const html = [
    "<html><body>",
    '<h1>第一章 星际边缘</h1>',
    '<p onclick="alert(1)">这是一段 AZW3 电子书正文 <script>evil()</script>。</p>',
    '<p><img src="kindle:embed:0001?mime=image/png" alt="星图" /></p>',
    "<!-- split -->",
    "<h1>第二章 远航回响</h1>",
    "<p>飞船再次跃迁，抵达新的星系。</p>",
    "</body></html>",
  ].join("\n");
  const htmlBuf = Buffer.from(html, "utf8");
  // Append 2-byte KF8 extra data entry: 1 byte payload 'X' + 1 byte length 0x02
  const extraPayload = Buffer.from([0x58, 0x02]);
  const textRec = Buffer.concat([htmlBuf, extraPayload]);
  const cssFlow = Buffer.from("body { font-size: 1em; }", "utf8");

  const fullNameBuf = Buffer.from("AZW3测试星海录", "utf8");
  const exthItems = [
    { type: 100, val: "林星辰" },
    { type: 101, val: "未来出版" },
    { type: 104, val: "9787000088888" },
    { type: 106, val: "2025-06-15" },
    { type: 201, val: 0 }, // cover at firstImageIndex + 0
  ];
  const exthRecs = exthItems.map((item) => {
    const data =
      typeof item.val === "number"
        ? (() => {
            const b = Buffer.alloc(4);
            b.writeUInt32BE(item.val, 0);
            return b;
          })()
        : Buffer.from(item.val, "utf8");
    const b = Buffer.alloc(8 + data.length);
    b.writeUInt32BE(item.type, 0);
    b.writeUInt32BE(8 + data.length, 4);
    data.copy(b, 8);
    return b;
  });
  const exthTotalLen = 12 + exthRecs.reduce((sum, r) => sum + r.length, 0);
  const exthHeader = Buffer.alloc(exthTotalLen);
  exthHeader.write("EXTH", 0, "ascii");
  exthHeader.writeUInt32BE(exthTotalLen, 4);
  exthHeader.writeUInt32BE(exthRecs.length, 8);
  let ep = 12;
  for (const r of exthRecs) {
    r.copy(exthHeader, ep);
    ep += r.length;
  }

  const mobiLen = 248;
  const mobiHeader = Buffer.alloc(mobiLen);
  mobiHeader.write("MOBI", 0, "ascii");
  mobiHeader.writeUInt32BE(mobiLen, 4);
  mobiHeader.writeUInt32BE(2, 8); // MOBI type = book
  mobiHeader.writeUInt32BE(65001, 12); // UTF-8
  mobiHeader.writeUInt32BE(8, 16); // fileVersion = 8 (KF8 / AZW3)
  mobiHeader.writeUInt32BE(16 + mobiLen + exthHeader.length, 0x44); // fullName offset inside r0
  mobiHeader.writeUInt32BE(fullNameBuf.length, 0x48); // fullName len
  mobiHeader.writeUInt32BE(0x40, 0x70); // EXTH flag
  mobiHeader.writeUInt32BE(0xffffffff, 0x5c); // firstImageIndex (patched below)
  mobiHeader.writeUInt32BE(4, 0xc0); // fdstIndex = record 4
  mobiHeader.writeUInt16BE(0x0002, 0xf2); // extraRecordDataFlags = 0x02 (TBS trailing entry)

  const palmDocHeader = Buffer.alloc(16);
  palmDocHeader.writeUInt16BE(1, 0); // uncompressed
  palmDocHeader.writeUInt32BE(htmlBuf.length + cssFlow.length, 4);
  palmDocHeader.writeUInt16BE(2, 8); // 2 text records: Flow 0 HTML + Flow 1 CSS
  palmDocHeader.writeUInt16BE(1, 10); // record size
  palmDocHeader.writeUInt16BE(0, 12); // no DRM

  // Records: 0=r0, 1=textRec (Flow 0 + trailing extra data), 2=cssFlow (Flow 1), 3=coverPng, 4=FDST
  mobiHeader.writeUInt32BE(3, 0x5c); // firstImageIndex = 3 (r0 offset 16 + 0x5c = 108)

  const fdst = Buffer.alloc(24);
  fdst.write("FDST", 0, "ascii");
  fdst.writeUInt32BE(12, 4);
  fdst.writeUInt32BE(2, 8); // 2 flows
  fdst.writeUInt32BE(0, 12); // Flow 0 start = 0
  fdst.writeUInt32BE(htmlBuf.length, 16); // Flow 0 end = HTML byte length
  fdst.writeUInt32BE(htmlBuf.length + cssFlow.length, 20); // Flow 1 end = HTML + CSS

  const r0 = Buffer.concat([palmDocHeader, mobiHeader, exthHeader, fullNameBuf]);
  const records = [r0, textRec, cssFlow, TINY_PNG, fdst];

  const palm = Buffer.alloc(78);
  palm.write("Azw3TestBook", 0, "ascii");
  palm.write("BOOKMOBI", 60, "ascii");
  palm.writeUInt16BE(records.length, 76);

  const offsets = Buffer.alloc(records.length * 8);
  let cursor = 78 + offsets.length;
  for (let i = 0; i < records.length; i++) {
    offsets.writeUInt32BE(cursor, i * 8);
    cursor += records[i].length;
  }

  return Buffer.concat([palm, offsets, ...records]);
}

describe("Enhancements v2: AZW3, Share Links, Default Scan Directory, WeRead/Douban Metadata", () => {
  let tmpDir: string;
  let dbPath: string;
  let prevDbEnv: string | undefined;
  let adminUser: UserRecord;
  let reader1: UserRecord;
  let reader2: UserRecord;
  let reader3: UserRecord;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-v2-"));
    dbPath = path.join(tmpDir, "test.db");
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
    const r1Id = Number(
      insUser.run("reader1", "读者一", null, "h", "USER", ts, ts).lastInsertRowid
    );
    const r2Id = Number(
      insUser.run("reader2", "读者二", null, "h", "USER", ts, ts).lastInsertRowid
    );
    const r3Id = Number(
      insUser.run("reader3", "读者三", null, "h", "USER", ts, ts).lastInsertRowid
    );
    adminUser = db.prepare("SELECT * FROM users WHERE id = ?").get(aId) as unknown as UserRecord;
    reader1 = db.prepare("SELECT * FROM users WHERE id = ?").get(r1Id) as unknown as UserRecord;
    reader2 = db.prepare("SELECT * FROM users WHERE id = ?").get(r2Id) as unknown as UserRecord;
    reader3 = db.prepare("SELECT * FROM users WHERE id = ?").get(r3Id) as unknown as UserRecord;
  });

  afterEach(() => {
    if (prevDbEnv === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = prevDbEnv;
    }
    resetDbForPath(dbPath);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("parses AZW3 (KF8) format with trailing extra-data stripping, FDST flow trimming, embedded cover, kindle:embed images & XSS safety", async () => {
    expect(inferFormatFromFilename("novel.azw3")).toBe("AZW3");
    const azw3Buf = buildSyntheticAzw3Buffer();
    const parsed = await parseAzw3Buffer(azw3Buf);
    expect(parsed.format).toBe("AZW3");
    expect(parsed.title).toBe("AZW3测试星海录");
    expect(parsed.author).toBe("林星辰");
    expect(parsed.metadata?.publisher).toBe("未来出版");
    expect(parsed.metadata?.isbn).toBe("9787000088888");
    expect(parsed.metadata?.publishDate).toBe("2025-06-15");
    expect(parsed.metadata?.coverBuffer).toBeInstanceOf(Buffer);
    expect(parsed.metadata?.coverExt).toBe("png");

    expect(parsed.chapters).toHaveLength(2);
    expect(parsed.chapters[0].title).toBe("第一章 星际边缘");
    expect(parsed.chapters[0].html).not.toContain("<script");
    expect(parsed.chapters[0].html).not.toContain("onclick");
    expect(parsed.chapters[0].html).toContain("data:image/png;base64,");
    expect(parsed.chapters[0].text).not.toContain("X\u0002");
    expect(parsed.chapters[1].title).toBe("第二章 远航回响");
    expect(parsed.chapters[1].html).toContain("飞船再次跃迁");
    expect(parsed.chapters[1].html).not.toContain("font-size");

    const dispatched = await parseEbookBuffer("AZW3", azw3Buf, "fallback");
    expect(dispatched.format).toBe("AZW3");
    expect(dispatched.chapters).toHaveLength(2);

    // DB migration from MOBI-only CHECK to AZW3 CHECK
    const legacyPath = path.join(tmpDir, "legacy-mobi.db");
    const legacyDb = new DatabaseSync(legacyPath);
    legacyDb.exec(`
      CREATE TABLE books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        format TEXT NOT NULL CHECK (format IN ('EPUB', 'TXT', 'PDF', 'MD', 'MOBI')),
        file_path TEXT NOT NULL,
        category_id INTEGER,
        series_id INTEGER,
        visibility TEXT NOT NULL DEFAULT 'PUBLIC'
      );
      INSERT INTO books (format, file_path) VALUES ('MOBI', 'a.mobi');
    `);
    legacyDb.exec("DROP TABLE books;");
    legacyDb.exec(`
      CREATE TABLE books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        format TEXT NOT NULL CHECK (format IN ('EPUB', 'TXT', 'PDF', 'MD', 'MOBI')),
        file_path TEXT NOT NULL
      );
      INSERT INTO books (format, file_path) VALUES ('MOBI', 'a.mobi');
    `);
    // Keep index-compatible stub tables? Better: use full legacy books table with only MOBI in CHECK
    legacyDb.exec("DROP TABLE books;");
    legacyDb.exec(`
      CREATE TABLE books (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        subtitle TEXT,
        author TEXT NOT NULL,
        rating REAL,
        publisher TEXT,
        publish_date TEXT,
        isbn TEXT,
        format TEXT NOT NULL CHECK (format IN ('EPUB', 'TXT', 'PDF', 'MD', 'MOBI')),
        read_status TEXT NOT NULL DEFAULT 'UNREAD',
        tags_json TEXT NOT NULL DEFAULT '[]',
        category_id INTEGER,
        series_id INTEGER,
        series_order INTEGER,
        summary TEXT,
        file_path TEXT NOT NULL,
        file_size INTEGER NOT NULL DEFAULT 0,
        cover_path TEXT,
        cover_source TEXT NOT NULL DEFAULT 'GENERATED',
        visibility TEXT NOT NULL DEFAULT 'PUBLIC',
        uploaded_by INTEGER,
        created_at TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO books (title, author, format, file_path) VALUES ('旧MOBI书', '旧作者', 'MOBI', 'a.mobi');
    `);
    initSchema(legacyDb);
    legacyDb
      .prepare(
        "INSERT INTO books (public_id, title, author, format, file_path, created_at, updated_at) VALUES (?, ?, ?, 'AZW3', 'b.azw3', '2026-01-01', '2026-01-01')"
      )
      .run("11111111-1111-4111-8111-111111111111", "AZW3书", "作者");
    const formats = legacyDb
      .prepare("SELECT format FROM books ORDER BY id ASC")
      .all() as { format: string }[];
    expect(formats.map((f) => f.format)).toEqual(["MOBI", "AZW3"]);
    legacyDb.close();
  });

  it("defaults server scan directory to /library/localStore and lets admin persist changes via settings API", async () => {
    const db = getDb(dbPath);
    expect(getServerScanDirectory(db)).toBe(DEFAULT_SERVER_SCAN_DIR);
    expect(DEFAULT_SERVER_SCAN_DIR).toBe("/library/localStore");

    // Reject traversal paths
    expect(() => setServerScanDirectory("/library/../etc", db)).toThrow("上级目录");
    expect(() => setServerScanDirectory("   ", db)).toThrow();

    const adminSession = createSession(adminUser.id, db);
    const adminCookieHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${adminSession.token}`,
    };

    // Guest & non-admin blocked from /api/admin/settings
    expect((await settingsGet(new Request("http://localhost/api/admin/settings"))).status).toBe(401);

    // Admin can read default and update it
    const adminSettingsGetRes = await settingsGet(
      new Request("http://localhost/api/admin/settings", {
        headers: adminCookieHeaders,
      })
    );
    expect(adminSettingsGetRes.status).toBe(200);
    expect(await adminSettingsGetRes.json()).toEqual({
      serverScanDirectory: "/library/localStore",
    });

    const patchRes = await settingsPatch(
      new Request("http://localhost/api/admin/settings", {
        method: "PATCH",
        headers: { "content-type": "application/json", ...adminCookieHeaders },
        body: JSON.stringify({ serverScanDirectory: "/library/customStore" }),
      })
    );
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toEqual({
      serverScanDirectory: "/library/customStore",
    });
    expect(getServerScanDirectory(db)).toBe("/library/customStore");
  });

  it("searches WeRead and Douban metadata cleanly, sanitizes HTML, and blocks SSRF covers", async () => {
    // Auth guard on metadata routes
    expect(
      (await metaSearchGet(new Request("http://localhost/api/metadata/search?q=三体"))).status
    ).toBe(401);
    expect(
      (
        await metaCoverPost(
          new Request("http://localhost/api/metadata/fetch-cover", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ coverUrl: "https://img3.doubanio.com/a.jpg" }),
          })
        )
      ).status
    ).toBe(401);

    const fakeFetcher: FetchLike = async (url) => {
      if (url.includes("book.douban.com/j/subject_suggest")) {
        return new Response(
          JSON.stringify([
            {
              id: "2567698",
              title: "三体",
              author_name: "刘慈欣",
              year: "2008",
              pic: "https://img3.doubanio.com/view/subject/s/public/s2768378.jpg",
              type: "b",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("book.douban.com/subject/2567698")) {
        // Mirrors real Douban markup: colons outside the label span, padded
        // rating value, votes on v:votes span without parentheses.
        return new Response(
          `<html><head><script type="application/ld+json">{"name":"三体","isbn":"9787536692930","author":[{"name":"刘慈欣"}]}</script></head>
           <body>
             <h1><span property="v:itemreviewed">三体：地球往事</span></h1>
             <div id="info">
               <span class="pl"> 作者</span>: <a href="https://search.douban.com/book/subject_search?search_text=刘慈欣">刘慈欣</a><br/>
               <span class="pl"> 出版社</span>: 重庆出版社<br/>
               <span class="pl"> 出版年</span>: 2008-1<br/>
               <span class="pl"> ISBN</span>: 9787536692930<br/>
             </div>
             <div class="rating_wrap">
               <strong class="ll rating_num" property="v:average"> 8.9 </strong>
               <div class="rating_sum">
                 <a href="comments" class="rating_people"><span property="v:votes">450000</span>人评价</a>
               </div>
             </div>
             <div class="related_info"><div class="intro"><p>文化大革命如火如荼进行的同时...<script>bad()</script></p></div></div>
             <div id="mainpic"><img src="https://img3.doubanio.com/view/subject/l/public/s2768378.jpg"/></div>
           </body></html>`,
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }
      if (url.includes("weread.qq.com/web/search/global")) {
        return new Response(
          JSON.stringify({
            books: [
              {
                bookInfo: {
                  bookId: "695233",
                  title: "三体全集",
                  author: "刘慈欣",
                  publisher: "重庆出版社",
                  intro: "雨果奖获奖作品",
                  cover: "https://cdn.weread.qq.com/cover/1.jpg",
                  newRating: 930,
                  newRatingCount: 296525,
                  readerLink: "https://weread.qq.com/web/reader/abc",
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const searchRes = await searchExternalBookMetadata("all", "三体", fakeFetcher);
    expect(searchRes.warnings).toEqual([]);
    expect(searchRes.items).toHaveLength(2);

    const doubanItem = searchRes.items.find((i) => i.source === "douban")!;
    expect(doubanItem.title).toBe("三体");
    expect(doubanItem.subtitle).toBe("地球往事");
    expect(doubanItem.author).toBe("刘慈欣");
    expect(doubanItem.publisher).toBe("重庆出版社");
    expect(doubanItem.publishDate).toBe("2008-01-01");
    expect(doubanItem.isbn).toBe("9787536692930");
    expect(doubanItem.rating).toBe(8.9);
    expect(doubanItem.ratingCount).toBe(450000);
    expect(doubanItem.summary).toContain("文化大革命");
    expect(doubanItem.summary).not.toContain("bad()");

    const wereadItem = searchRes.items.find((i) => i.source === "weread")!;
    expect(wereadItem.title).toBe("三体全集");
    expect(wereadItem.rating).toBe(9.3);
    expect(wereadItem.publisher).toBe("重庆出版社");

    // Graceful partial degradation when one source fails
    const partialFetcher: FetchLike = async (url, init) => {
      if (url.includes("douban")) throw new Error("HTTP 403");
      return fakeFetcher(url, init);
    };
    const partialRes = await searchExternalBookMetadata("all", "三体", partialFetcher);
    expect(partialRes.items).toHaveLength(1);
    expect(partialRes.warnings).toHaveLength(1);

    // Direct Douban HTML parser XSS check
    const parsedDirect = parseDoubanSubjectHtml(
      "<div class='related_info'><div class='intro'><p><script>alert(1)</script>安全简介</p></div></div>",
      "12345"
    );
    expect(parsedDirect.summary).toBe("安全简介");

    // SSRF protection on fetchAndStoreRemoteCover
    const dummyImgFetcher: FetchLike = async () =>
      new Response(new Uint8Array(TINY_PNG), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    await expect(
      fetchAndStoreRemoteCover("http://img3.doubanio.com/a.jpg", dummyImgFetcher)
    ).rejects.toThrow("不允许拉取");
    await expect(
      fetchAndStoreRemoteCover("https://127.0.0.1/a.jpg", dummyImgFetcher)
    ).rejects.toThrow("不允许拉取");
    await expect(
      fetchAndStoreRemoteCover("https://evil.example.com/a.jpg", dummyImgFetcher)
    ).rejects.toThrow("不允许拉取");

    const savedCover = await fetchAndStoreRemoteCover(
      "https://img3.doubanio.com/view/subject/l/public/s2768378.jpg",
      dummyImgFetcher
    );
    expect(savedCover).toMatch(/^\/uploads\/covers\/.+\.png$/);

    // Reject SVG/HTML disguised as cover
    const svgFetcher: FetchLike = async () =>
      new Response("<svg xmlns='http://www.w3.org/2000/svg'></svg>", {
        status: 200,
        headers: { "content-type": "image/svg+xml" },
      });
    await expect(
      fetchAndStoreRemoteCover("https://img3.doubanio.com/evil.svg", svgFetcher)
    ).rejects.toThrow("不是有效的光栅图片");
  });

  it("supports public guest share links and private share tokens that auto-grant visibility on login", async () => {
    const db = getDb(dbPath);
    const adminSession = createSession(adminUser.id, db);
    const privBuf = Buffer.from("专属分享测试正文内容，分享后登录自动获得权限。", "utf8");
    const pubBuf = Buffer.from("公开测试正文内容，无需登录即可阅读。", "utf8");

    const privUpload = await uploadReaderBook(
      {
        user: reader1,
        fileBuffer: privBuf,
        fileExt: "txt",
        format: "TXT",
        title: "读者一的专属珍藏",
      },
      db
    );
    const pubUpload = await uploadReaderBook(
      {
        user: adminUser,
        fileBuffer: pubBuf,
        fileExt: "txt",
        format: "TXT",
        title: "公开共享好书",
      },
      db
    );
    db.prepare("UPDATE books SET visibility = 'PUBLIC' WHERE id = ?").run(
      pubUpload.book.id
    );

    // Guest cannot generate share token (401)
    expect(
      (
        await shareGet(new Request(`http://localhost/api/books/${privUpload.book.publicId}/share`), {
          params: Promise.resolve({ id: privUpload.book.publicId }),
        })
      ).status
    ).toBe(401);

    // Public book share requires no token
    const pubShareRes = await shareGet(
      new Request(`http://localhost/api/books/${pubUpload.book.publicId}/share`, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminSession.token}` },
      }),
      { params: Promise.resolve({ id: pubUpload.book.publicId }) }
    );
    expect(pubShareRes.status).toBe(200);
    expect(await pubShareRes.json()).toEqual({
      isPublic: true,
      token: null,
      sharePath: `/read/${pubUpload.book.publicId}`,
    });

    // Private book generates persistent share token; resetting invalidates old token
    const tok1 = getOrCreateBookShareToken(privUpload.book.id, db, false);
    expect(tok1).toMatch(/^[0-9a-f]{32}$/);
    expect(getOrCreateBookShareToken(privUpload.book.id, db, false)).toBe(tok1);

    // Wrong token rejected
    expect(
      claimBookShareForUser(reader2, privUpload.book.publicId, "badtoken", db).status
    ).toBe("invalid_token");

    // Valid token grants reader2 visibility & adds to shelf, while reader3 remains blocked
    const claim1 = claimBookShareForUser(reader2, privUpload.book.publicId, tok1, db);
    expect(claim1.status).toBe("ok");
    if (claim1.status === "ok") {
      expect(claim1.granted).toBe(true);
      expect(claim1.alreadyAccessible).toBe(false);
    }
    expect(getBookDetailForUser(reader2, privUpload.book.id, db).status).toBe("ok");
    expect(getBookDetailForUser(reader3, privUpload.book.id, db).status).toBe("forbidden");

    // Re-claiming is idempotent
    const claim2 = claimBookShareForUser(reader2, privUpload.book.publicId, tok1, db);
    expect(claim2.status).toBe("ok");
    if (claim2.status === "ok") {
      expect(claim2.granted).toBe(false);
      expect(claim2.alreadyAccessible).toBe(true);
    }

    // Resetting token invalidates old link for reader3
    const tok2 = getOrCreateBookShareToken(privUpload.book.id, db, true);
    expect(tok2).not.toBe(tok1);
    expect(
      claimBookShareForUser(reader3, privUpload.book.publicId, tok1, db).status
    ).toBe("invalid_token");
    expect(getBookDetailForUser(reader3, privUpload.book.id, db).status).toBe("forbidden");

    // Claim API rejects unauthenticated guest
    expect(
      (
        await shareClaimPost(
          new Request("http://localhost/api/books/share/claim", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ publicId: privUpload.book.publicId, token: tok2 }),
          })
        )
      ).status
    ).toBe(401);

    // Rotate API works for admin
    const rotateRes = await sharePost(
      new Request(`http://localhost/api/books/${privUpload.book.publicId}/share`, {
        method: "POST",
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${adminSession.token}`,
        },
      }),
      { params: Promise.resolve({ id: privUpload.book.publicId }) }
    );
    expect(rotateRes.status).toBe(200);
    const rotateJson = (await rotateRes.json()) as { token: string; sharePath: string };
    expect(rotateJson.token).not.toBe(tok2);
    expect(rotateJson.sharePath).toContain(`share=${rotateJson.token}`);

    deleteBookRecord(privUpload.book.id, db);
    deleteBookRecord(pubUpload.book.id, db);
  });

  it("bundles pdfjs CMaps and standard_fonts so non-embedded CJK Type0/GBK PDFs render text cleanly", () => {
    expect(fs.existsSync(path.resolve("public/pdfjs/pdf.worker.min.mjs"))).toBe(true);
    expect(fs.existsSync(path.resolve("public/pdfjs/cmaps/GBK-EUC-H.bcmap"))).toBe(true);
    expect(fs.existsSync(path.resolve("public/pdfjs/cmaps/UniGB-UCS2-H.bcmap"))).toBe(true);
    expect(fs.existsSync(path.resolve("public/pdfjs/standard_fonts/FoxitSerif.pfb"))).toBe(true);

    const readerSrc = fs.readFileSync(
      path.resolve("components/reader/PdfCanvasReader.tsx"),
      "utf8"
    );
    expect(readerSrc).toContain('workerSrc = "/pdfjs/pdf.worker.min.mjs"');
    expect(readerSrc).toContain('cMapUrl: "/pdfjs/cmaps/"');
    expect(readerSrc).toContain("cMapPacked: true");
    expect(readerSrc).toContain('standardFontDataUrl: "/pdfjs/standard_fonts/"');
  });
});
