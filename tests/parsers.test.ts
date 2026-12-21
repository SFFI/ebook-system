import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  buildTxtBookIndex,
  parseEpubBuffer,
  parseTxtBuffer,
  parseTxtMetadataOnly,
  MAX_TXT_CHUNK_CHARS,
  parseMarkdownBuffer,
  parsePdfBuffer,
  parseMobiBuffer,
  parseMobiMetadataOnly,
  parseEbookBuffer,
} from "../lib/parsers";
import { inspectMobiFileFast, parseEpubMetadataOnly } from "../lib/parsers";
import { validateRasterCoverFile } from "../lib/storage";

// Minimal valid 1x1 PNG for EPUB cover tests
const TINY_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082",
  "hex"
);

async function buildTestEpub3(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/ops/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );
  zip.file("OEBPS/ops/images/cover.png", TINY_PNG);
  zip.file(
    "OEBPS/ops/nav.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>目录</title></head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="./text/ch1.xhtml#top">第一章 起点</a></li>
        <li><a href="text/ch2.xhtml">第二章 深空</a></li>
      </ol>
    </nav>
  </body>
</html>`
  );
  zip.file(
    "OEBPS/ops/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">uuid:non-isbn-id</dc:identifier>
    <dc:identifier opf:scheme="ISBN">978-7-5366-9293-0</dc:identifier>
    <dc:title>深空测试录</dc:title>
    <dc:creator>林景明</dc:creator>
    <dc:publisher>星海出版社</dc:publisher>
    <dc:date>2024-08-12T00:00:00Z</dc:date>
    <dc:description>一部用于单元测试的 EPUB3 电子书。</dc:description>
    <meta name="cover" content="cover-img"/>
  </metadata>
  <manifest>
    <item id="nav" href="./nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-img" href="./images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="./text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`
  );
  zip.file(
    "OEBPS/ops/text/ch1.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <title>第一章 起点</title>
    <style>body { background: red; }</style>
    <script>window.__xss = true;</script>
  </head>
  <body>
    <h1 id="top" style="color: rgb(255, 0, 0);">第一章 起点</h1>
    <p onclick="alert(1)" style="font-size: 12px;">这是一段包含 <strong>加粗</strong> 与 <em>斜体</em> 的正文。<script>alert('bad')</script></p>
    <blockquote><p>星空之下，万物皆有其序。</p></blockquote>
    <ul><li>条目甲</li><li>条目乙</li></ul>
    <table><thead><tr><th>参数</th><th>数值</th></tr></thead><tbody><tr><td>距离</td><td>4.2 光年</td></tr></tbody></table>
    <p><a href="javascript:alert(1)">恶意链接</a> / <a href="https://example.com">安全链接</a></p>
    <p><img src="javascript:alert(1)" alt="bad" /><img src="../images/cover.png" alt="inline" /></p>
  </body>
</html>`
  );
  zip.file(
    "OEBPS/ops/text/ch2.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章 深空</title></head>
  <body>
    <h1>第二章 深空</h1>
    <p>飞船掠过寂静的暗尘带，远处恒星的微光映亮了舷窗。</p>
  </body>
</html>`
  );

  return zip.generateAsync({ type: "nodebuffer" });
}

async function buildTestEpub2Ncx(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );
  zip.file(
    "OEBPS/toc.ncx",
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <navMap>
    <navPoint id="n1">
      <navLabel><text>序章</text></navLabel>
      <content src="text/preface.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`
  );
  zip.file(
    "content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">9787536692930</dc:identifier>
    <dc:title>旧版格式测试</dc:title>
    <dc:creator>测试作者</dc:creator>
  </metadata>
  <manifest>
    <item id="ncx" href="OEBPS/toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="c1" href="OEBPS/text/preface.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="c1"/>
  </spine>
</package>`
  );
  zip.file(
    "OEBPS/text/preface.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <body><p>旧版 EPUB2 通过 NCX 提取章节标题。</p></body>
</html>`
  );
  return zip.generateAsync({ type: "nodebuffer" });
}

async function buildTestPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle("长安与丝绸之路图鉴");
  doc.setAuthor("王景行");
  doc.setSubject("历史地理图鉴");
  doc.addPage([595.28, 841.89]);
  doc.addPage([595.28, 841.89]);
  doc.addPage([595.28, 841.89]);
  return Buffer.from(await doc.save());
}

function compressPalmDocLiteral(buf: Buffer): Buffer {
  const chunks: Buffer[] = [];
  let i = 0;
  while (i < buf.length) {
    const b = buf[i];
    if (b === 0 || (b >= 9 && b <= 0x7f)) {
      chunks.push(Buffer.from([b]));
      i++;
    } else {
      const runLen = Math.min(8, buf.length - i);
      const slice: number[] = [runLen];
      for (let k = 0; k < runLen; k++) {
        slice.push(buf[i + k]);
      }
      chunks.push(Buffer.from(slice));
      i += runLen;
    }
  }
  return Buffer.concat(chunks);
}
void compressPalmDocLiteral;

export function buildSampleMobi(opts: {
  fullName: string;
  exth: Array<{ type: number; value: string | number }>;
  coverImage: Buffer | null;
  html: string;
  encryptionType: number;
  compression?: 1 | 2;
  rawCompressedText?: Buffer;
}): Buffer {
  const fullNameBuf = Buffer.from(opts.fullName, "utf8");
  const exthRecords: Buffer[] = [];
  for (const item of opts.exth) {
    const dataBuf =
      typeof item.value === "number"
        ? (() => {
            const b = Buffer.alloc(4);
            b.writeUInt32BE(item.value, 0);
            return b;
          })()
        : Buffer.from(item.value, "utf8");
    const rec = Buffer.alloc(8 + dataBuf.length);
    rec.writeUInt32BE(item.type, 0);
    rec.writeUInt32BE(8 + dataBuf.length, 4);
    dataBuf.copy(rec, 8);
    exthRecords.push(rec);
  }
  const exthPayload = Buffer.concat(exthRecords);
  const exthHeader = Buffer.alloc(12 + exthPayload.length);
  exthHeader.write("EXTH", 0, "ascii");
  exthHeader.writeUInt32BE(12 + exthPayload.length, 4);
  exthHeader.writeUInt32BE(exthRecords.length, 8);
  exthPayload.copy(exthHeader, 12);

  const mobiHeaderLen = 232;
  const mobiHeader = Buffer.alloc(mobiHeaderLen);
  mobiHeader.write("MOBI", 0, "ascii");
  mobiHeader.writeUInt32BE(mobiHeaderLen, 4);
  mobiHeader.writeUInt32BE(2, 8); // Mobipocket book
  mobiHeader.writeUInt32BE(65001, 12); // UTF-8
  mobiHeader.writeUInt32BE(6, 16); // version
  const fullNameOff = 16 + mobiHeaderLen + exthHeader.length;
  mobiHeader.writeUInt32BE(fullNameOff, 0x44);
  mobiHeader.writeUInt32BE(fullNameBuf.length, 0x48);
  const exthFlags = 0x40;
  mobiHeader.writeUInt32BE(exthFlags, 0x70);

  const rawHtmlBuf = Buffer.from(opts.html, "utf8");
  const textRecordPayload = opts.rawCompressedText ?? rawHtmlBuf;
  const compressionMode = opts.compression ?? 1;

  const palmDocHeader = Buffer.alloc(16);
  palmDocHeader.writeUInt16BE(compressionMode, 0);
  palmDocHeader.writeUInt32BE(rawHtmlBuf.length, 4);
  palmDocHeader.writeUInt16BE(1, 8); // 1 text record
  palmDocHeader.writeUInt16BE(4096, 10);
  palmDocHeader.writeUInt16BE(opts.encryptionType, 12);

  const coverRecordIdx = opts.coverImage ? 2 : 0xffffffff;
  mobiHeader.writeUInt32BE(coverRecordIdx, 0x5c);

  const records: Buffer[] = [
    Buffer.concat([palmDocHeader, mobiHeader, exthHeader, fullNameBuf]),
    textRecordPayload,
  ];

  if (opts.coverImage) {
    records.push(opts.coverImage);
  }

  const palmHeader = Buffer.alloc(78);
  palmHeader.write("SampleMobiBook", 0, "ascii");
  palmHeader.write("BOOKMOBI", 60, "ascii");
  palmHeader.writeUInt16BE(records.length, 76);

  const offsetTable = Buffer.alloc(records.length * 8);
  let cursor = 78 + offsetTable.length;
  for (let i = 0; i < records.length; i++) {
    offsetTable.writeUInt32BE(cursor, i * 8);
    cursor += records[i].length;
  }

  return Buffer.concat([palmHeader, offsetTable, ...records]);
}

describe("Ebook format parsers", () => {
  it("parses EPUB3 metadata, cover, TOC, relative paths, and sanitizes chapter HTML", async () => {
    const epubBuf = await buildTestEpub3();
    const parsed = await parseEpubBuffer(epubBuf);

    expect(parsed.format).toBe("EPUB");
    expect(parsed.title).toBe("深空测试录");
    expect(parsed.author).toBe("林景明");
    expect(parsed.metadata.title).toBe("深空测试录");
    expect(parsed.metadata.author).toBe("林景明");
    expect(parsed.metadata.publisher).toBe("星海出版社");
    expect(parsed.metadata.publishDate).toBe("2024-08-12");
    expect(parsed.metadata.isbn).toBe("978-7-5366-9293-0");
    expect(parsed.metadata.summary).toBe("一部用于单元测试的 EPUB3 电子书。");
    expect(parsed.metadata.coverBuffer).toBeInstanceOf(Buffer);
    expect(parsed.metadata.coverBuffer!.length).toBeGreaterThan(0);
    expect(parsed.metadata.coverExt).toBe("png");

    expect(parsed.toc).toHaveLength(2);
    expect(parsed.toc[0]).toMatchObject({ id: "epub-ch-0", title: "第一章 起点", index: 0 });
    expect(parsed.toc[1]).toMatchObject({ id: "epub-ch-1", title: "第二章 深空", index: 1 });

    expect(parsed.chapters).toHaveLength(2);
    const ch1Html = parsed.chapters[0].html;
    expect(ch1Html).not.toContain("<script");
    expect(ch1Html).not.toContain("<style");
    expect(ch1Html).not.toContain("onclick");
    expect(ch1Html).not.toContain("style=");
    expect(ch1Html).not.toContain("javascript:");
    expect(ch1Html).toContain("<blockquote>");
    expect(ch1Html).toContain("<table>");
    expect(ch1Html).toContain("<strong>加粗</strong>");
    expect(ch1Html).toContain("https://example.com");
    // Relative ../images/cover.png resolved to data:image/png;base64,...
    expect(ch1Html).toContain("data:image/png;base64,");
  });

  it("parses EPUB2 NCX TOC and throws clear error on invalid EPUB", async () => {
    const epub2 = await buildTestEpub2Ncx();
    const parsed = await parseEpubBuffer(epub2);
    expect(parsed.title).toBe("旧版格式测试");
    expect(parsed.metadata.isbn).toBe("9787536692930");
    expect(parsed.chapters).toHaveLength(1);
    expect(parsed.chapters[0].title).toBe("序章");

    await expect(parseEpubBuffer(Buffer.from("not-a-valid-epub"))).rejects.toThrow();
  });

  it("parses TXT with BOM, Chinese/English headings, preamble chapter, and XSS escaping", () => {
    const raw = [
      "\uFEFF本书是一部测试小说。",
      "",
      "第一章 启程",
      "他望着星空 <script>alert('xss')</script> 陷入沉思。",
      "",
      "第二章 远航",
      "飞船进入曲率轨道。",
      "",
      "Chapter 3: Arrival",
      "They finally landed on the distant planet.",
    ].join("\r\n");

    const parsed = parseTxtBuffer(Buffer.from(raw, "utf8"), "测试TXT");
    expect(parsed.format).toBe("TXT");
    expect(parsed.title).toBe("测试TXT");
    expect(parsed.chapters).toHaveLength(4);
    expect(parsed.chapters[0].title).toBe("序言 / 开篇");
    expect(parsed.chapters[1].title).toBe("第一章 启程");
    expect(parsed.chapters[2].title).toBe("第二章 远航");
    expect(parsed.chapters[3].title).toBe("Chapter 3: Arrival");
    expect(parsed.chapters[1].html).toContain("&lt;script&gt;");
    expect(parsed.chapters[1].html).not.toContain("<script>");
    expect(parsed.toc.map((t) => t.id)).toEqual([
      "txt-ch-0",
      "txt-ch-1",
      "txt-ch-2",
      "txt-ch-3",
    ]);
  });

  it("falls back to a single chapter when TXT has no chapter headings", () => {
    const parsed = parseTxtBuffer(Buffer.from("单段短文内容。\n第二行内容。", "utf8"), "短文标题");
    expect(parsed.chapters).toHaveLength(1);
    expect(parsed.chapters[0].title).toBe("短文标题");
    expect(parsed.chapters[0].html).toContain("<p>单段短文内容。</p>");
  });

  it("indexes and chunks large TXT files without headings or with huge chapters into bounded chunks", () => {
    // 1. Instant metadata helper
    const meta = parseTxtMetadataOnly(Buffer.alloc(0), "超大TXT合集");
    expect(meta.title).toBe("超大TXT合集");

    // 2. Unchaptered large TXT (~200KB) auto-splits into bounded chunks
    const bigParagraph = "这是一段用于测试大体积TXT分片加载性能的长文本，包含标点与普通字符。".repeat(15);
    const lines: string[] = [];
    for (let i = 1; i <= 260; i++) {
      lines.push(`第${i}段：${bigParagraph}`);
    }
    const unchapteredBuf = Buffer.from(lines.join("\n"), "utf8");
    const idx = buildTxtBookIndex(unchapteredBuf, "无目录超大TXT");
    expect(idx.totalChapters).toBeGreaterThanOrEqual(8);
    expect(idx.toc.length).toBe(idx.totalChapters);
    expect(idx.toc[0].title).toContain("第 1 节");
    for (let i = 0; i < idx.totalChapters; i++) {
      const ch = idx.getChapter(i);
      expect(ch.html.length).toBeGreaterThan(0);
      expect(ch.html.length).toBeLessThan(MAX_TXT_CHUNK_CHARS * 4);
    }
  });

  it("parses Markdown into clean HTML with H1/H2 TOC anchor IDs and ignores code fences", async () => {
    const md = [
      "# 分布式架构手册",
      "",
      "开篇简介。",
      "",
      "## 共识与复制",
      "",
      "```bash",
      "# 这是代码注释，不应出现在目录中",
      "echo hello",
      "```",
      "",
      "## **容错设计** 与 `限流`",
      "",
      "| 模式 | 说明 |",
      "| --- | --- |",
      "| 熔断 | 防止雪崩 |",
    ].join("\n");

    const parsed = await parseMarkdownBuffer(Buffer.from(md, "utf8"), "fallback-filename");
    expect(parsed.format).toBe("MD");
    expect(parsed.title).toBe("分布式架构手册");
    expect(parsed.chapters).toHaveLength(1);
    expect(parsed.chapters[0].id).toBe("md-all");
    expect(parsed.toc).toEqual([
      { id: "md-heading-0", title: "分布式架构手册", index: 0 },
      { id: "md-heading-1", title: "共识与复制", index: 1 },
      { id: "md-heading-2", title: "容错设计 与 限流", index: 2 },
    ]);

    const html = parsed.chapters[0].html;
    expect(html).toContain('id="md-heading-0"');
    expect(html).toContain('id="md-heading-1"');
    expect(html).toContain('id="md-heading-2"');
    expect(html).toContain("<table>");
    expect(parsed.rawMarkdown).toBe(md);
  });

  it("parses PDF page count and metadata and throws on corrupt PDF", async () => {
    const pdfBuf = await buildTestPdf();
    const parsed = await parsePdfBuffer(pdfBuf, "备用标题");

    expect(parsed.format).toBe("PDF");
    expect(parsed.totalPages).toBe(3);
    expect(parsed.title).toBe("长安与丝绸之路图鉴");
    expect(parsed.author).toBe("王景行");
    expect(parsed.metadata?.title).toBe("长安与丝绸之路图鉴");
    expect(parsed.metadata?.author).toBe("王景行");
    expect(parsed.chapters).toEqual([]);
    expect(parsed.toc).toEqual([]);

    await expect(parsePdfBuffer(Buffer.from("not-a-pdf"))).rejects.toThrow();
  });

  it("parses PDF resiliently when CreationDate or Info metadata contains malformed bytes", async () => {
    const doc = await PDFDocument.create();
    doc.setTitle("小王子");
    doc.setAuthor("Antoine de Saint-Exupéry");
    doc.addPage([595.28, 841.89]);
    doc.addPage([595.28, 841.89]);
    // Inject a malformed /CreationDate string that causes pdf-lib's getCreationDate() to throw
    const infoRef = doc.context.trailerInfo.Info;
    const infoDict = doc.context.lookup(infoRef);
    expect(infoDict).toBeInstanceOf(PDFDict);
    (infoDict as PDFDict).set(
      PDFName.of("CreationDate"),
      PDFString.of("ó\uFFFD…à5\u0015<ê8ËºPß½ýé")
    );

    const malformedPdf = Buffer.from(await doc.save());
    const parsed = await parsePdfBuffer(malformedPdf, "The Little Prince");

    expect(parsed.format).toBe("PDF");
    expect(parsed.totalPages).toBe(2);
    expect(parsed.title).toBe("小王子");
    expect(parsed.author).toBe("Antoine de Saint-Exupéry");
    // Malformed CreationDate/ModDate must never throw and simply omits publishDate
    expect(parsed.metadata?.publishDate).toBeUndefined();
  });

  it("dispatches all four formats via parseEbookBuffer", async () => {
    const [epubBuf, pdfBuf] = await Promise.all([buildTestEpub3(), buildTestPdf()]);

    const epubRes = await parseEbookBuffer("EPUB", epubBuf, "fallback");
    expect(epubRes.format).toBe("EPUB");
    expect(epubRes.title).toBe("深空测试录");

    const txtRes = await parseEbookBuffer("TXT", Buffer.from("第一章 测试\n内容"), "txt-title");
    expect(txtRes.format).toBe("TXT");
    expect(txtRes.chapters).toHaveLength(1);

    const mdRes = await parseEbookBuffer("MD", Buffer.from("# 标题\n正文"), "md-title");
    expect(mdRes.format).toBe("MD");
    expect(mdRes.toc).toHaveLength(1);

    const pdfRes = await parseEbookBuffer("PDF", pdfBuf, "pdf-title");
    expect(pdfRes.format).toBe("PDF");
    expect(pdfRes.totalPages).toBe(3);
  });

  it("parses MOBI PalmDOC books (EXTH metadata, cover, inline image, pagebreak chapters, XSS sanitization, and DRM guard)", async () => {
    const mobiBuf = buildSampleMobi({
      fullName: "星海孤航：远岸档案",
      exth: [
        { type: 100, value: "顾星河" },
        { type: 101, value: "星海出版社" },
        { type: 103, value: "一部用于测试的 MOBI 电子书" },
        { type: 104, value: "9787544795128" },
        { type: 106, value: "2023-04-10T00:00:00+00:00" },
        { type: 201, value: 0 }, // cover offset 0 from firstImageIndex
      ],
      coverImage: TINY_PNG,
      html: [
        "<html><body>",
        "<h1>第一章 启航</h1><p>深空舰队起锚。<script>alert(1)</script></p>",
        '<p><img recindex="00001" alt="封面" /></p>',
        "<mbp:pagebreak/>",
        '<h2>第二章 跃迁</h2><p onclick="bad()">曲率引擎点火。</p>',
        "</body></html>",
      ].join(""),
      encryptionType: 0,
    });

    const preview = parseMobiMetadataOnly(mobiBuf);
    expect(preview.isDrmProtected).toBe(false);
    expect(preview.hasEmbeddedCover).toBe(true);
    expect(preview.metadata.title).toBe("星海孤航：远岸档案");
    expect(preview.metadata.author).toBe("顾星河");
    expect(preview.metadata.publisher).toBe("星海出版社");
    expect(preview.metadata.publishDate).toBe("2023-04-10");
    expect(preview.metadata.isbn).toBe("9787544795128");
    expect(preview.metadata.coverBuffer?.equals(TINY_PNG)).toBe(true);

    const full = await parseMobiBuffer(mobiBuf, "fallback");
    expect(full.format).toBe("MOBI");
    expect(full.title).toBe("星海孤航：远岸档案");
    expect(full.author).toBe("顾星河");
    expect(full.chapters).toHaveLength(2);
    expect(full.toc.map((t) => t.title)).toEqual(["第一章 启航", "第二章 跃迁"]);
    expect(full.chapters[0].html).toContain("data:image/png;base64,");
    expect(full.chapters[0].html).not.toContain("<script");
    expect(full.chapters[1].html).not.toContain("onclick");
    expect(full.chapters[1].text).toContain("曲率引擎点火");

    // Verify PalmDOC LZ77 decompression (0xC0..0xFF space+char and 2-byte LZ77 back-reference)
    // Plaintext: "<p>Hello Hello!</p>" (16 bytes: "<p>" + "Hello" + " Hello" via 0xC0|'H' + "ello" + "!" + "</p>")
    const lz77Payload = Buffer.concat([
      Buffer.from("<p>Hel", "ascii"),
      Buffer.from([
        0xc0 | "H".charCodeAt(0), // 0xC8 -> " H"
        "e".charCodeAt(0),
        "l".charCodeAt(0),
        "l".charCodeAt(0),
        "o".charCodeAt(0),
        "!".charCodeAt(0),
      ]),
      Buffer.from("</p>", "ascii"),
    ]);
    const lz77Mobi = buildSampleMobi({
      fullName: "PalmDOC LZ77 测试",
      exth: [],
      coverImage: null,
      html: "<p>Hello Hello!</p>",
      rawCompressedText: lz77Payload,
      compression: 2,
      encryptionType: 0,
    });
    const lzFull = await parseMobiBuffer(lz77Mobi);
    expect(lzFull.chapters[0].text).toBe("Hel Hello!");

    const dispatched = await parseEbookBuffer("MOBI", mobiBuf, "fallback");
    expect(dispatched.format).toBe("MOBI");
    expect(dispatched.chapters).toHaveLength(2);

    // DRM-protected MOBI must throw a clear error
    const drmBuf = buildSampleMobi({
      fullName: "加密书",
      exth: [],
      coverImage: null,
      html: "<p>secret</p>",
      encryptionType: 2,
    });
    await expect(parseMobiBuffer(drmBuf)).rejects.toThrow(/DRM/);
  });

  it("strips Markdown XSS payloads via strict DOM allowlist sanitizer", async () => {
    const xssPayload = [
      "# 安全标题",
      "",
      '<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"></iframe>',
      "",
      "[编码协议链接](&#x6a;avascript:alert(1))",
      "",
      '<a href=javascript:alert(1)>裸链接</a>',
      "",
      '<object data="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;"></object>',
      "",
      '<img src="x" onerror="alert(1)" />',
      "",
      "![危险图片](javascript:alert(2))",
      "",
      "---",
      "",
      "正常第一行<br>正常第二行",
      "",
      "![安全配图](https://example.com/safe.png)",
      "",
      "<script>alert('xss')</script>",
      "",
      "[安全外链](https://example.com/docs)",
    ].join("\n");

    const parsed = await parseMarkdownBuffer(Buffer.from(xssPayload, "utf8"));
    const html = parsed.chapters[0].html;

    expect(html).toContain('id="md-heading-0"');
    expect(html).toContain("安全标题");
    expect(html).toContain("<hr>");
    expect(html).toContain("<br>");
    expect(html).toContain("https://example.com/safe.png");
    expect(html).toContain("https://example.com/docs");
    expect(html).not.toMatch(/<iframe\b/i);
    expect(html).not.toMatch(/<object\b/i);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/srcdoc/i);
    expect(html).not.toMatch(/onerror/i);
    expect(html).not.toMatch(/javascript:/i);
  });

  it("validates cover uploads to reject SVG and non-raster formats", () => {
    expect(validateRasterCoverFile("cover.png", "image/png")).toEqual({
      valid: true,
      ext: "png",
    });
    expect(validateRasterCoverFile("cover.webp", "image/webp")).toEqual({
      valid: true,
      ext: "webp",
    });
    expect(validateRasterCoverFile("cover.svg", "image/svg+xml").valid).toBe(false);
    expect(validateRasterCoverFile("cover.svg", "").valid).toBe(false);
    expect(validateRasterCoverFile("cover.png", "image/svg+xml").valid).toBe(false);
    expect(validateRasterCoverFile("cover.html", "text/html").valid).toBe(false);
  });
});
