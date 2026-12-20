import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { hashPassword } from "../lib/auth";
import { getDb, resetDbForPath } from "../lib/db";
import { getBookReaderPayload, listBooksForUser } from "../lib/books";
import {
  importScannedLocalBooks,
  importUploadedBookBatch,
  scanLocalDirectory,
} from "../lib/import-scanner";
import {
  parseEpubMetadataOnly,
  parseMobiBuffer,
  parseMobiMetadataOnly,
} from "../lib/parsers";
import { listCategoriesForUser } from "../lib/categories";
import { listSeriesForUser } from "../lib/series";
import type { UserRecord } from "../lib/types";

const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082",
  "hex"
);

async function buildSampleEpub(title: string, author: string, isbn: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
  );
  zip.file(
    "OEBPS/content.opf",
    `
<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:publisher>扫描测试出版社</dc:publisher>
    <dc:date>2025-03-15</dc:date>
    <dc:identifier>${isbn}</dc:identifier>
    <meta name="cover" content="cov"/>
  </metadata>
  <manifest>
    <item id="cov" href="cover.png" media-type="image/png" properties="cover-image"/>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/></spine>
</package>`
  );
  zip.file("OEBPS/cover.png", TINY_PNG);
  zip.file(
    "OEBPS/ch1.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第一章</h1><p>测试正文。</p></body></html>`
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

function buildMinimalTestMobi(
  fullName: string,
  author: string,
  publisher: string,
  isbn: string,
  html: string
): Buffer {
  const fullNameBuf = Buffer.from(fullName, "utf8");
  const exthList: Array<{ type: number; val: string }> = [
    { type: 100, val: author },
    { type: 101, val: publisher },
    { type: 104, val: isbn },
  ];
  const exthRecs = exthList.map((e) => {
    const v = Buffer.from(e.val, "utf8");
    const b = Buffer.alloc(8 + v.length);
    b.writeUInt32BE(e.type, 0);
    b.writeUInt32BE(8 + v.length, 4);
    v.copy(b, 8);
    return b;
  });
  const exthPayload = Buffer.concat(exthRecs);
  const exthHeader = Buffer.alloc(12 + exthPayload.length);
  exthHeader.write("EXTH", 0, "ascii");
  exthHeader.writeUInt32BE(12 + exthPayload.length, 4);
  exthHeader.writeUInt32BE(exthRecs.length, 8);
  exthPayload.copy(exthHeader, 12);

  const mobiLen = 232;
  const mobiHeader = Buffer.alloc(mobiLen);
  mobiHeader.write("MOBI", 0, "ascii");
  mobiHeader.writeUInt32BE(mobiLen, 4);
  mobiHeader.writeUInt32BE(2, 8);
  mobiHeader.writeUInt32BE(65001, 12);
  mobiHeader.writeUInt32BE(6, 16);
  mobiHeader.writeUInt32BE(16 + mobiLen + exthHeader.length, 0x44);
  mobiHeader.writeUInt32BE(fullNameBuf.length, 0x48);
  mobiHeader.writeUInt32BE(0x40, 0x70);
  mobiHeader.writeUInt32BE(0xffffffff, 0x5c);

  const htmlBuf = Buffer.from(html, "utf8");
  const r0 = Buffer.concat([Buffer.alloc(16), mobiHeader, exthHeader, fullNameBuf]);
  r0.writeUInt16BE(1, 0); // uncompressed
  r0.writeUInt32BE(htmlBuf.length, 4);
  r0.writeUInt16BE(1, 8);
  r0.writeUInt16BE(0, 12);

  const palm = Buffer.alloc(78);
  palm.write("TestMobi", 0, "ascii");
  palm.write("BOOKMOBI", 60, "ascii");
  palm.writeUInt16BE(2, 76);
  const offsets = Buffer.alloc(16);
  offsets.writeUInt32BE(94, 0);
  offsets.writeUInt32BE(94 + r0.length, 8);
  return Buffer.concat([palm, offsets, r0, htmlBuf]);
}

describe("T8 Dual-Mode Import (Single-Book Parse Preview + Local Directory Scan)", () => {
  let tmpDir: string;
  let scanDir: string;
  let dbPath: string;
  let adminUser: UserRecord;
  let reader1: UserRecord;
  let reader2: UserRecord;

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-t8-import-"));
    scanDir = path.join(tmpDir, "library");
    dbPath = path.join(tmpDir, "t8.db");
    fs.mkdirSync(path.join(scanDir, "科幻小说"), { recursive: true });
    fs.mkdirSync(path.join(scanDir, "技术笔记"), { recursive: true });
    process.env.DATABASE_PATH = dbPath;

    const db = getDb(dbPath);
    const hash = hashPassword("secret123");
    const ts = new Date().toISOString();
    const ins = db.prepare(
      `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const a = ins.run("admin_t8", "管理员", "a@t8.local", hash, "ADMIN", "ACTIVE", ts, ts);
    const r1 = ins.run("r1_t8", "读者一", "r1@t8.local", hash, "USER", "ACTIVE", ts, ts);
    const r2 = ins.run("r2_t8", "读者二", "r2@t8.local", hash, "USER", "ACTIVE", ts, ts);

    adminUser = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(a.lastInsertRowid)) as unknown as UserRecord;
    reader1 = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(r1.lastInsertRowid)) as unknown as UserRecord;
    reader2 = db.prepare("SELECT * FROM users WHERE id = ?").get(Number(r2.lastInsertRowid)) as unknown as UserRecord;
  });

  afterAll(() => {
    resetDbForPath(dbPath);
    delete process.env.DATABASE_PATH;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("extracts EPUB metadata fast even when OPF XML has leading whitespace", async () => {
    const epubBuf = await buildSampleEpub("前导空白测试", "林星", "9787000011111");
    const preview = await parseEpubMetadataOnly(epubBuf);
    expect(preview.metadata.title).toBe("前导空白测试");
    expect(preview.metadata.author).toBe("林星");
    expect(preview.metadata.publisher).toBe("扫描测试出版社");
    expect(preview.metadata.publishDate).toBe("2025-03-15");
    expect(preview.metadata.isbn).toBe("9787000011111");
    expect(preview.hasEmbeddedCover).toBe(true);
  });

  it("scans a local directory recursively, detects sibling covers & corrupt files, imports with auto-category & ACL, and deduplicates on re-scan", async () => {
    const db = getDb(dbPath);

    // Write multi-format books (EPUB/PDF/TXT/MOBI) + sibling cover + unsupported file + corrupt file into scanDir
    const epubBuf = await buildSampleEpub("深空远征", "陈远", "9787000022222");
    fs.writeFileSync(path.join(scanDir, "科幻小说", "deep-space.epub"), epubBuf);

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle("微型系统手册");
    pdfDoc.setAuthor("李架构");
    pdfDoc.addPage([595, 842]);
    fs.writeFileSync(path.join(scanDir, "技术笔记", "systems.pdf"), Buffer.from(await pdfDoc.save()));
    fs.writeFileSync(path.join(scanDir, "技术笔记", "systems.png"), TINY_PNG);

    fs.writeFileSync(
      path.join(scanDir, "科幻小说", "rogue-beacon.txt"),
      "第一章 启程\n驶入寂静航道。\n\n第二章 归航\n重返母港。\n",
      "utf8"
    );
    const mobiBuf = buildMinimalTestMobi(
      "星河战记",
      "陈星海",
      "未来书局",
      "9787000033333",
      "<html><body><h1>第一章 出击</h1><p>舰队升空。</p></body></html>"
    );
    fs.writeFileSync(path.join(scanDir, "科幻小说", "galaxy-war.mobi"), mobiBuf);
    fs.writeFileSync(path.join(scanDir, "ignored.azw3"), Buffer.from("not-supported"));
    fs.writeFileSync(path.join(scanDir, "corrupt.epub"), Buffer.from("broken-zip-bytes"));

    // 1. Scan directory (recursive)
    const scan1 = await scanLocalDirectory(scanDir, { recursive: true }, db);
    expect(scan1.totalFound).toBe(5); // ignored.azw3 skipped
    expect(scan1.newCount).toBe(4);
    expect(scan1.duplicateCount).toBe(0);
    expect(scan1.invalidCount).toBe(1);

    const pdfCandidate = scan1.items.find((i) => i.format === "PDF")!;
    expect(pdfCandidate.title).toBe("微型系统手册");
    expect(pdfCandidate.siblingCoverPath).toContain("systems.png");
    expect(pdfCandidate.subDir).toBe("技术笔记");

    const epubCandidate = scan1.items.find(
      (i) => i.format === "EPUB" && !i.parseError
    )!;
    expect(epubCandidate.title).toBe("深空远征");
    expect(epubCandidate.hasEmbeddedCover).toBe(true);

    const mobiCandidate = scan1.items.find((i) => i.format === "MOBI")!;
    expect(mobiCandidate.title).toBe("星河战记");
    expect(mobiCandidate.author).toBe("陈星海");
    expect(mobiCandidate.publisher).toBe("未来书局");
    expect(mobiCandidate.isbn).toBe("9787000033333");
    expect(mobiCandidate.parseError).toBeNull();

    // 2. Batch import valid files as RESTRICTED for reader1 only, with autoCategoryFromSubDir
    const importable = scan1.items.filter((i) => !i.alreadyImported && !i.parseError);
    const imported = await importScannedLocalBooks(
      importable.map((i) => ({
        filePath: i.filePath,
        siblingCoverPath: i.siblingCoverPath,
        subDir: i.subDir,
        title: i.title,
        author: i.author,
      })),
      {
        visibility: "RESTRICTED",
        allowedUserIds: [reader1.id],
        tags: ["目录扫描"],
        autoCategoryFromSubDir: true,
        skipDuplicates: true,
      },
      adminUser,
      db
    );

    expect(imported.importedCount).toBe(4);
    expect(imported.skippedCount).toBe(0);
    expect(imported.failedCount).toBe(0);

    // Verify source files in scanDir were NEVER modified or deleted
    expect(fs.existsSync(path.join(scanDir, "科幻小说", "deep-space.epub"))).toBe(true);
    expect(fs.existsSync(path.join(scanDir, "技术笔记", "systems.pdf"))).toBe(true);
    expect(fs.existsSync(path.join(scanDir, "科幻小说", "rogue-beacon.txt"))).toBe(true);
    expect(fs.existsSync(path.join(scanDir, "科幻小说", "galaxy-war.mobi"))).toBe(true);

    // Verify auto-created categories from subdirs
    const { flat: cats } = listCategoriesForUser(adminUser, db);
    expect(cats.map((c) => c.name)).toEqual(
      expect.arrayContaining(["科幻小说", "技术笔记"])
    );

    // Verify strict ACL: reader1 sees 4 books, reader2 sees 0
    expect(listBooksForUser(reader1, {}, db).books).toHaveLength(4);
    expect(listBooksForUser(reader2, {}, db).books).toHaveLength(0);
    const importedBookId = imported.importedBooks[0].id;
    expect((await getBookReaderPayload(reader1, importedBookId, db)).status).toBe("ok");
    expect((await getBookReaderPayload(reader2, importedBookId, db)).status).toBe("forbidden");

    // 3. Re-scan same directory -> all 4 valid books are flagged alreadyImported!
    const scan2 = await scanLocalDirectory(scanDir, { recursive: true }, db);
    expect(scan2.duplicateCount).toBe(4);
    expect(scan2.newCount).toBe(0);

    // 4. Browser folder batch upload skips already-imported duplicate & imports a new book
    const seriesList = listSeriesForUser(adminUser, db);
    expect(seriesList).toBeDefined();

    const batchRes = await importUploadedBookBatch(
      [
        { fileName: "deep-space.epub", buffer: epubBuf }, // duplicate!
        {
          fileName: "fresh-note.md",
          buffer: Buffer.from("# 本地文件夹上传书\n\n正文内容。", "utf8"),
        },
        {
          fileName: "bad-book.pdf",
          buffer: Buffer.from("not-a-pdf"),
        },
      ],
      {
        visibility: "PUBLIC",
        tags: ["本地文件夹"],
        skipDuplicates: true,
      },
      adminUser,
      db
    );

    expect(batchRes.importedCount).toBe(1);
    expect(batchRes.skippedCount).toBe(1);
    expect(batchRes.failedCount).toBe(1);
    expect(listBooksForUser(reader2, {}, db).books).toHaveLength(1);
  });
});
