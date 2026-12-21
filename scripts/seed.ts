import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import zlib from "node:zlib";
import JSZip from "jszip";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { getDb, withTransaction, nowIso } from "../lib/db";
import {
  deleteBookFile,
  deleteCoverFile,
  saveBookBuffer,
  saveCoverBuffer,
} from "../lib/storage";
import { parseEpubBuffer, parsePdfBuffer } from "../lib/parsers";
import type { BookFormat, BookReadStatus, BookVisibility } from "../lib/types";

export interface SeedOptions {
  reset?: boolean;
  dbPath?: string;
}

export interface SeedSummary {
  skipped: boolean;
  users: number;
  categories: number;
  series: number;
  books: number;
  shelfItems: number;
  progress: number;
  notes: number;
  bookIds: Record<string, number>;
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

// --- Pure-Node RGB PNG Generator ---

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

interface CoverPalette {
  top: [number, number, number];
  bottom: [number, number, number];
  accent: [number, number, number];
  motif: "orbit" | "horizon" | "beacon" | "nebula" | "grid" | "nodes" | "arch" | "classified";
}

function generateCoverPng(palette: CoverPalette, width = 400, height = 600): Buffer {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);

  const spineWidth = 16;
  const borderInset = 22;
  const cx = Math.floor(width * 0.56);
  const cy = Math.floor(height * 0.42);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // PNG filter type 0 (None)
    const t = y / (height - 1);

    for (let x = 0; x < width; x++) {
      const idx = rowOffset + 1 + x * 3;

      let r = Math.round(palette.top[0] + (palette.bottom[0] - palette.top[0]) * t);
      let g = Math.round(palette.top[1] + (palette.bottom[1] - palette.top[1]) * t);
      let b = Math.round(palette.top[2] + (palette.bottom[2] - palette.top[2]) * t);

      // Subtle vertical shading for book jacket texture
      const vignette = Math.max(0, 1 - Math.hypot((x - width / 2) / width, (y - height / 2) / height) * 0.55);
      r = Math.round(r * vignette);
      g = Math.round(g * vignette);
      b = Math.round(b * vignette);

      // Hardcover spine shadow on the left
      if (x < spineWidth) {
        r = Math.round(r * 0.65);
        g = Math.round(g * 0.65);
        b = Math.round(b * 0.65);
      } else if (x === spineWidth) {
        r = Math.min(255, r + 26);
        g = Math.min(255, g + 26);
        b = Math.min(255, b + 26);
      }

      // Crisp editorial inner frame
      const inFrameBounds =
        x >= borderInset &&
        x <= width - borderInset &&
        y >= borderInset &&
        y <= height - borderInset;
      const onFrameEdge =
        inFrameBounds &&
        (x <= borderInset + 2 ||
          x >= width - borderInset - 2 ||
          y <= borderInset + 2 ||
          y >= height - borderInset - 2);
      if (onFrameEdge) {
        r = palette.accent[0];
        g = palette.accent[1];
        b = palette.accent[2];
      }

      // Subtle cover geometric motifs
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      if (palette.motif === "orbit") {
        if (dist < 68 || Math.abs(dist - 92) < 2.5 || Math.abs(dist - 126) < 1.5) {
          const glow = dist < 68 ? 0.55 : 0.72;
          r = Math.round(r * (1 - glow) + palette.accent[0] * glow);
          g = Math.round(g * (1 - glow) + palette.accent[1] * glow);
          b = Math.round(b * (1 - glow) + palette.accent[2] * glow);
        }
      } else if (palette.motif === "horizon") {
        const horizonY = Math.floor(height * 0.56);
        if (Math.abs(y - horizonY) < 3 || (y > horizonY && dist < 95)) {
          const alpha = dist < 95 ? 0.45 : 0.85;
          r = Math.round(r * (1 - alpha) + palette.accent[0] * alpha);
          g = Math.round(g * (1 - alpha) + palette.accent[1] * alpha);
          b = Math.round(b * (1 - alpha) + palette.accent[2] * alpha);
        }
      } else if (palette.motif === "beacon") {
        const beamWidth = 14 + (y / height) * 95;
        if (Math.abs(dx) < beamWidth && y > 140 && y < 440) {
          const alpha = 0.28;
          r = Math.round(r * (1 - alpha) + palette.accent[0] * alpha);
          g = Math.round(g * (1 - alpha) + palette.accent[1] * alpha);
          b = Math.round(b * (1 - alpha) + palette.accent[2] * alpha);
        }
        if (dist < 38) {
          r = palette.accent[0];
          g = palette.accent[1];
          b = palette.accent[2];
        }
      } else if (palette.motif === "nebula") {
        if (Math.abs(Math.hypot(dx * 0.7, dy * 1.3) - 86) < 4 || dist < 42) {
          const alpha = dist < 42 ? 0.65 : 0.5;
          r = Math.round(r * (1 - alpha) + palette.accent[0] * alpha);
          g = Math.round(g * (1 - alpha) + palette.accent[1] * alpha);
          b = Math.round(b * (1 - alpha) + palette.accent[2] * alpha);
        }
      } else if (palette.motif === "grid") {
        if (
          (x > 48 && x < width - 48 && y > 180 && y < 420 && (x - 48) % 44 < 2) ||
          (y > 180 && y < 420 && (y - 180) % 44 < 2)
        ) {
          r = Math.round(r * 0.65 + palette.accent[0] * 0.35);
          g = Math.round(g * 0.65 + palette.accent[1] * 0.35);
          b = Math.round(b * 0.65 + palette.accent[2] * 0.35);
        }
      } else if (palette.motif === "nodes") {
        const rOuter = Math.hypot(x - cx, y - 240);
        const rLeft = Math.hypot(x - 125, y - 345);
        const rRight = Math.hypot(x - 290, y - 345);
        if (rOuter < 30 || rLeft < 22 || rRight < 22) {
          const alpha = 0.55;
          r = Math.round(r * (1 - alpha) + palette.accent[0] * alpha);
          g = Math.round(g * (1 - alpha) + palette.accent[1] * alpha);
          b = Math.round(b * (1 - alpha) + palette.accent[2] * alpha);
        }
      } else if (palette.motif === "arch") {
        const archTop = Math.hypot(dx, Math.min(0, y - 330));
        if (Math.abs(archTop - 85) < 4 || (y >= 330 && (Math.abs(Math.abs(dx) - 85) < 4 || y === 430))) {
          r = palette.accent[0];
          g = palette.accent[1];
          b = palette.accent[2];
        }
      } else if (palette.motif === "classified") {
        if (Math.abs(y - (140 + (x % 80) * 4)) < 12 || (y > 360 && y < 430)) {
          const alpha = 0.24;
          r = Math.round(r * (1 - alpha) + palette.accent[0] * alpha);
          g = Math.round(g * (1 - alpha) + palette.accent[1] * alpha);
          b = Math.round(b * (1 - alpha) + palette.accent[2] * alpha);
        }
      }

      // Editorial title & author accent bars in the lower third
      if (
        (y >= 462 && y <= 470 && x >= 54 && x <= width - 78) ||
        (y >= 482 && y <= 490 && x >= 54 && x <= width - 128) ||
        (y >= 528 && y <= 535 && x >= 54 && x <= 178)
      ) {
        const barColor: [number, number, number] =
          y >= 528 ? palette.accent : [242, 245, 250];
        r = barColor[0];
        g = barColor[1];
        b = barColor[2];
      }

      raw[idx] = Math.max(0, Math.min(255, r));
      raw[idx + 1] = Math.max(0, Math.min(255, g));
      raw[idx + 2] = Math.max(0, Math.min(255, b));
    }
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 2; // RGB color type
  ihdrData[10] = 0; // deflate
  ihdrData[11] = 0; // adaptive filter
  ihdrData[12] = 0; // non-interlaced

  const idatData = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdrData),
    pngChunk("IDAT", idatData),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- EPUB3 Generator ---

interface EpubChapterDraft {
  title: string;
  paragraphs: string[];
  quote?: string;
}

interface EpubSpec {
  title: string;
  author: string;
  publisher: string;
  publishDate: string;
  isbn: string;
  summary: string;
  coverPng: Buffer;
  chapters: EpubChapterDraft[];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function buildEpubBuffer(spec: EpubSpec): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  zip.file("OEBPS/images/cover.png", spec.coverPng);
  zip.file(
    "OEBPS/styles/book.css",
    `body { font-family: serif; line-height: 1.8; margin: 1.5rem; }
h1 { font-size: 1.4rem; margin-bottom: 1rem; }
p { text-indent: 2em; margin: 0.85rem 0; }
blockquote { border-left: 3px solid #64748b; padding-left: 1rem; color: #475569; }`
  );

  const chapterManifestItems: string[] = [];
  const chapterSpineItems: string[] = [];
  const navListItems: string[] = [];

  spec.chapters.forEach((ch, idx) => {
    const num = idx + 1;
    const href = `text/chapter-${num}.xhtml`;
    const bodyParagraphs = ch.paragraphs.map((p) => `    <p>${escapeXml(p)}</p>`).join("\n");
    const quoteBlock = ch.quote
      ? `\n    <blockquote><p>${escapeXml(ch.quote)}</p></blockquote>`
      : "";

    zip.file(
      `OEBPS/${href}`,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh-CN" lang="zh-CN">
  <head>
    <title>${escapeXml(ch.title)}</title>
    <link rel="stylesheet" type="text/css" href="../styles/book.css"/>
  </head>
  <body>
    <h1>${escapeXml(ch.title)}</h1>
${bodyParagraphs}${quoteBlock}
  </body>
</html>`
    );

    chapterManifestItems.push(
      `    <item id="ch-${num}" href="${href}" media-type="application/xhtml+xml"/>`
    );
    chapterSpineItems.push(`    <itemref idref="ch-${num}"/>`);
    navListItems.push(
      `        <li><a href="${href}">${escapeXml(ch.title)}</a></li>`
    );
  });

  zip.file(
    "OEBPS/nav.xhtml",
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">
  <head>
    <title>目录</title>
  </head>
  <body>
    <nav epub:type="toc" id="toc">
      <h1>目录</h1>
      <ol>
${navListItems.join("\n")}
      </ol>
    </nav>
  </body>
</html>`
  );

  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="book-id">urn:isbn:${escapeXml(spec.isbn)}</dc:identifier>
    <dc:title>${escapeXml(spec.title)}</dc:title>
    <dc:creator>${escapeXml(spec.author)}</dc:creator>
    <dc:publisher>${escapeXml(spec.publisher)}</dc:publisher>
    <dc:date>${escapeXml(spec.publishDate)}</dc:date>
    <dc:language>zh-CN</dc:language>
    <dc:description>${escapeXml(spec.summary)}</dc:description>
    <meta name="cover" content="cover-image"/>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="css" href="styles/book.css" media-type="text/css"/>
${chapterManifestItems.join("\n")}
  </manifest>
  <spine>
${chapterSpineItems.join("\n")}
  </spine>
</package>`
  );

  return zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

// --- Real 4-Page Historical Atlas PDF Generator ---

async function buildSilkRoadPdf(): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle("长安与丝绸之路：历史图鉴");
  pdfDoc.setAuthor("王景行");
  pdfDoc.setSubject("唐代长安城与陆海丝绸之路历史地理图鉴");
  pdfDoc.setKeywords(["历史", "丝绸之路", "唐代"]);

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const ink = rgb(0.14, 0.12, 0.11);
  const parchment = rgb(0.97, 0.94, 0.87);
  const ochre = rgb(0.76, 0.48, 0.19);
  const crimson = rgb(0.62, 0.2, 0.19);
  const jade = rgb(0.16, 0.45, 0.4);
  const muted = rgb(0.38, 0.34, 0.3);

  const addFrame = (page: ReturnType<typeof pdfDoc.addPage>) => {
    page.drawRectangle({ x: 0, y: 0, width: pageWidth, height: pageHeight, color: parchment });
    page.drawRectangle({
      x: 32,
      y: 32,
      width: pageWidth - 64,
      height: pageHeight - 64,
      borderColor: ochre,
      borderWidth: 2,
    });
    page.drawRectangle({
      x: 40,
      y: 40,
      width: pageWidth - 80,
      height: pageHeight - 80,
      borderColor: crimson,
      borderWidth: 0.75,
    });
  };

  // Page 1: Title Plate & Silk Road Overview Map
  const p1 = pdfDoc.addPage([pageWidth, pageHeight]);
  addFrame(p1);
  p1.drawRectangle({ x: 64, y: 635, width: pageWidth - 128, height: 135, color: ink });
  p1.drawText("CHANG'AN & THE SILK ROAD", {
    x: 88,
    y: 720,
    size: 24,
    font: fontBold,
    color: parchment,
  });
  p1.drawText("A HISTORICAL ATLAS OF THE TANG ERA (618 - 907 CE)", {
    x: 88,
    y: 686,
    size: 11,
    font: fontRegular,
    color: ochre,
  });
  p1.drawText("Author: Wang Jingxing  |  Publisher: Zhonghua Book Company", {
    x: 88,
    y: 658,
    size: 10,
    font: fontRegular,
    color: rgb(0.86, 0.82, 0.74),
  });

  // Schematic Silk Road Corridor Diagram
  p1.drawText("PLATE I. OVERLAND SILK ROAD CORRIDOR", {
    x: 64,
    y: 600,
    size: 12,
    font: fontBold,
    color: ink,
  });

  const cities: { name: string; x: number; y: number; note: string }[] = [
    { name: "Chang'an", x: 95, y: 430, note: "Capital & East Market" },
    { name: "Dunhuang", x: 210, y: 465, note: "Hexi Corridor Gateway" },
    { name: "Turpan", x: 295, y: 495, note: "Northern Oasis Route" },
    { name: "Kashgar", x: 370, y: 460, note: "Pamir Pass Junction" },
    { name: "Samarkand", x: 445, y: 495, note: "Sogdian Trade Hub" },
    { name: "Chang'an->West", x: 490, y: 440, note: "Persia & Byzantium" },
  ];

  for (let i = 0; i < cities.length - 1; i++) {
    p1.drawLine({
      start: { x: cities[i].x, y: cities[i].y },
      end: { x: cities[i + 1].x, y: cities[i + 1].y },
      thickness: 2.5,
      color: crimson,
    });
  }
  for (const c of cities) {
    p1.drawCircle({ x: c.x, y: c.y, size: 6, color: ochre, borderColor: ink, borderWidth: 1 });
    p1.drawText(c.name, { x: c.x - 26, y: c.y + 14, size: 9, font: fontBold, color: ink });
    p1.drawText(c.note, { x: c.x - 34, y: c.y - 18, size: 7.5, font: fontRegular, color: muted });
  }

  p1.drawText("Historical Overview:", { x: 64, y: 360, size: 12, font: fontBold, color: ink });
  p1.drawText(
    "During the 7th through 9th centuries, Chang'an stood as the world's largest cosmopolitan metropolis.",
    { x: 64, y: 338, size: 10, font: fontRegular, color: ink }
  );
  p1.drawText(
    "Stretching from Mingde Gate through the Hexi Corridor and across the Pamir Plateau, caravans linked",
    { x: 64, y: 320, size: 10, font: fontRegular, color: ink }
  );
  p1.drawText(
    "Central Plains silk, ceramics, and papermaking with Central Asian horses, spices, glassware, and astronomy.",
    { x: 64, y: 302, size: 10, font: fontRegular, color: ink }
  );

  // Page 2: Chang'an 108-Ward Urban Plan
  const p2 = pdfDoc.addPage([pageWidth, pageHeight]);
  addFrame(p2);
  p2.drawText("PLATE II. TANG CHANG'AN CITY PLAN (108 WARDS)", {
    x: 64,
    y: 755,
    size: 15,
    font: fontBold,
    color: ink,
  });
  p2.drawLine({ start: { x: 64, y: 742 }, end: { x: 531, y: 742 }, thickness: 1.5, color: ochre });

  // City Outer Wall
  const cityX = 74;
  const cityY = 160;
  const cityW = 447;
  const cityH = 540;
  p2.drawRectangle({ x: cityX, y: cityY, width: cityW, height: cityH, color: rgb(0.93, 0.88, 0.78), borderColor: ink, borderWidth: 2 });

  // Imperial City & Palace
  p2.drawRectangle({ x: cityX + 135, y: cityY + 455, width: 177, height: 75, color: crimson, borderColor: ink, borderWidth: 1.2 });
  p2.drawText("IMPERIAL PALACE", { x: cityX + 168, y: cityY + 496, size: 10, font: fontBold, color: parchment });
  p2.drawText("Daming Palace", { x: cityX + 175, y: cityY + 478, size: 8.5, font: fontRegular, color: parchment });

  // 12 North-South avenues, 14 East-West streets
  const colStep = cityW / 10;
  const rowStep = (cityH - 120) / 10;
  for (let c = 1; c < 10; c++) {
    p2.drawLine({
      start: { x: cityX + c * colStep, y: cityY + 15 },
      end: { x: cityX + c * colStep, y: cityY + 450 },
      thickness: c === 5 ? 2.2 : 0.7,
      color: c === 5 ? crimson : muted,
    });
  }
  for (let r = 1; r < 10; r++) {
    p2.drawLine({
      start: { x: cityX + 15, y: cityY + r * rowStep },
      end: { x: cityX + cityW - 15, y: cityY + r * rowStep },
      thickness: r === 2 || r === 8 ? 1.8 : 0.7,
      color: r === 2 || r === 8 ? ochre : muted,
    });
  }

  // West Market & East Market
  p2.drawRectangle({ x: cityX + 38, y: cityY + 70, width: 88, height: 68, color: jade, borderColor: ink, borderWidth: 1 });
  p2.drawText("WEST MARKET", { x: cityX + 48, y: cityY + 106, size: 9, font: fontBold, color: parchment });
  p2.drawText("Persian Merchants", { x: cityX + 48, y: cityY + 90, size: 7.5, font: fontRegular, color: parchment });

  p2.drawRectangle({ x: cityX + 321, y: cityY + 70, width: 88, height: 68, color: ochre, borderColor: ink, borderWidth: 1 });
  p2.drawText("EAST MARKET", { x: cityX + 334, y: cityY + 106, size: 9, font: fontBold, color: parchment });
  p2.drawText("Scholars & Guilds", { x: cityX + 334, y: cityY + 90, size: 7.5, font: fontRegular, color: parchment });

  p2.drawText("MINGDE GATE (SOUTH AXIS)", { x: cityX + 168, y: cityY - 14, size: 9, font: fontBold, color: ink });

  // Page 3: Caravan Trade & Historical Timeline
  const p3 = pdfDoc.addPage([pageWidth, pageHeight]);
  addFrame(p3);
  p3.drawText("PLATE III. CARAVAN COMMERCE & CHRONOLOGY", {
    x: 64,
    y: 755,
    size: 15,
    font: fontBold,
    color: ink,
  });
  p3.drawLine({ start: { x: 64, y: 742 }, end: { x: 531, y: 742 }, thickness: 1.5, color: ochre });

  const milestones = [
    { year: "138 BCE", title: "Zhang Qian's Embassy", desc: "Han Dynasty opens diplomatic and overland routes across Hexi." },
    { year: "73-94 CE", title: "Protectorate of the Western Regions", desc: "Military agricultural garrisons secure the Tarim Basin oases." },
    { year: "627 CE", title: "Xuanzang's Pilgrimage West", desc: "Monk travels via Turpan and Samarkand to Nalanda and returns with sutras." },
    { year: "751 CE", title: "Battle of Talas", desc: "Tang and Abbasid forces clash in Central Asia; papermaking spreads westward." },
    { year: "789 CE", title: "Maritime Shift & Gaofu", desc: "Overland caravans coexist with Guangzhou and Quanzhou sea trade networks." },
  ];

  milestones.forEach((m, idx) => {
    const y = 665 - idx * 112;
    p3.drawRectangle({ x: 68, y: y - 52, width: 459, height: 82, color: rgb(0.99, 0.97, 0.92), borderColor: ochre, borderWidth: 1 });
    p3.drawRectangle({ x: 68, y: y - 52, width: 86, height: 82, color: idx % 2 === 0 ? crimson : jade });
    p3.drawText(m.year, { x: 80, y: y - 12, size: 11, font: fontBold, color: parchment });
    p3.drawText(m.title, { x: 170, y: y + 10, size: 12, font: fontBold, color: ink });
    p3.drawText(m.desc, { x: 170, y: y - 18, size: 9.5, font: fontRegular, color: muted });
  });

  // Page 4: Cultural Exchange & Goods Chart
  const p4 = pdfDoc.addPage([pageWidth, pageHeight]);
  addFrame(p4);
  p4.drawText("PLATE IV. CIVILIZATIONAL EXCHANGE MATRIX", {
    x: 64,
    y: 755,
    size: 15,
    font: fontBold,
    color: ink,
  });
  p4.drawLine({ start: { x: 64, y: 742 }, end: { x: 531, y: 742 }, thickness: 1.5, color: ochre });

  const columns = [
    {
      title: "EASTWARD TO EURASIA",
      color: crimson,
      items: ["Raw Silk & Brocade", "Papermaking Technology", "Celadon & Tricolor Glaze", "Tea & Lacquerware", "Printing & Gunpowder"],
    },
    {
      title: "WESTWARD TO CHANG'AN",
      color: jade,
      items: ["Ferghana War Horses", "Cobalt & Glassware", "Grapes & Pomegranates", "Nestorian & Buddhist Art", "West Asian Music & Dance"],
    },
  ];

  columns.forEach((col, idx) => {
    const boxX = idx === 0 ? 68 : 306;
    p4.drawRectangle({ x: boxX, y: 275, width: 221, height: 430, color: rgb(0.99, 0.97, 0.92), borderColor: col.color, borderWidth: 1.5 });
    p4.drawRectangle({ x: boxX, y: 655, width: 221, height: 50, color: col.color });
    p4.drawText(col.title, { x: boxX + 18, y: 674, size: 11, font: fontBold, color: parchment });
    col.items.forEach((item, itemIdx) => {
      const iy = 605 - itemIdx * 66;
      p4.drawCircle({ x: boxX + 24, y: iy + 3, size: 4, color: col.color });
      p4.drawText(item, { x: boxX + 38, y: iy, size: 10.5, font: fontBold, color: ink });
      p4.drawLine({ start: { x: boxX + 18, y: iy - 22 }, end: { x: boxX + 203, y: iy - 22 }, thickness: 0.6, color: rgb(0.85, 0.8, 0.72) });
    });
  });

  p4.drawText("COLOPHON & ARCHIVAL NOTE", { x: 68, y: 220, size: 11, font: fontBold, color: ink });
  p4.drawText(
    "This four-plate historical atlas reconstructs the urban layout of Tang Chang'an and the principal",
    { x: 68, y: 198, size: 9.5, font: fontRegular, color: muted }
  );
  p4.drawText(
    "nodes of the Silk Road based on Dunhuang manuscripts, Tang institutional histories, and archaeological surveys.",
    { x: 68, y: 182, size: 9.5, font: fontRegular, color: muted }
  );

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}

// --- Seed Content Specifications ---

const THREE_BODY_CHAPTERS: EpubChapterDraft[] = [
  {
    title: "第一章 科学边界的裂痕",
    paragraphs: [
      "2007年深秋，北京近郊的国家级纳米研究中心依旧灯火通明。汪淼站在暗室的观察窗前，看着高分辨率显微镜屏幕上缓缓浮现的金属表面纹理，一阵说不出的寒意顺着脊背攀了上来。",
      "在过去短短两个月里，全球多个顶尖基础物理实验室接连出现了违背经典力学与量子统计规律的反常数据。粒子对撞机的能级曲线像被无形的手擦去了一段，随后又在完全相同的时间刻度上恢复如初，误差精确到纳秒级。",
      "更令科学家们感到动摇的是，多名国际知名的理论物理学家在毫无征兆的情况下选择结束生命。遗书中没有痛苦与绝望，只有几句近乎梦呓般的短句——有的写着“物理学从来没有存在过”，有的反复提及一个名叫“科学边界”的神秘学术沙龙。",
      "刑警史强推门而入，粗粝的声音打破了实验室的死寂。他把一叠现场照片摊在实验台上，指向其中一张拍摄于绝密会议室的合影：“汪教授，这半年里自杀的十二位学者，全都在同一个名单上。我们需要一位真正懂前沿物理的人，替我们进去看看。”",
      "窗外的秋风卷过白杨树叶，发出沙沙的声响。汪淼低头看着照片里那些熟悉的名字，忽然意识到，自己熟悉的那个由严密公式和可重复实验支撑的世界，已经悄然裂开了一道缝隙。",
    ],
    quote: "“宇宙将为你闪烁。”——当自然规律不再保持恒定，理性的基石也将随之震颤。",
  },
  {
    title: "第二章 三体游戏与恒乱纪元",
    paragraphs: [
      "通过一位已故物理学家的遗孀杨冬留下的线索，汪淼登录了一个名为《三体》的沉浸式虚拟现实终端。头戴显示器亮起的刹那，干燥的烈风与无边无际的赭黄色荒原扑面而来。",
      "他的游戏ID注册为“海人”。不远处，两名身着粗布长袍的旅人正在干裂的土地上艰难跋涉。其中一个粗壮黝黑的汉子自称周文王，身旁跟着一位瘦弱的随从。天空的太阳正以一种极其缓慢却诡异的弧度下沉，地平线尽头隐约可见三座巍峨的金字塔。",
      "周文王指着天上的星辰解释这个世界的运行法则：这里只有恒纪元与乱纪元两种气候。当两颗飞星出现、天空严寒冻结时，文明只能脱水保存；而当漫长的乱纪元结束、稳定的恒纪元到来时，人们才被浸泡复活，在酷热与风沙中重建城市与历法。",
      "汪淼意识到，这个虚拟世界描绘的正是一个拥有三颗恒星的星系。三体系统在经典力学中根本不存在通用的解析解，微弱的初始扰动就足以彻底改写行星的轨道。千百年来，无数代文明试图用巨型单摆、二进制人列计算机乃至星象占卜去预测太阳的升起，却一次次在三日凌空或双日连珠中化为焦土。",
      "当宏伟的三体远征舰队在干旱的平原上列阵时，汪淼摘下头盔，后背已被冷汗浸透。他终于明白，这不仅仅是一款游戏，而是一份跨越四光年的文明求救实录。",
    ],
    quote: "在混沌的三体世界里，生存的唯一奢望，竟是一次毫无征兆的稳定日出。",
  },
  {
    title: "第三章 红岸基地的遥远回声",
    paragraphs: [
      "追查的脉络最终指向了退休天体物理学家叶文洁。在华北山区早已废弃的红岸雷达峰下，巨大的抛物面天线像一尊沉默的青铜巨兽矗立在暮色中，锈迹斑斑的钢架间长满了野草。",
      "二十世纪六七十年代，红岸基地表面上是一座监听敌方卫星与导弹轨迹的军事工程，实际上却肩负着一项绝密使命——寻找地外文明并向宇宙发出人类的问候。然而，普通的调频与调幅信号在星际尘埃和太阳电磁噪声面前脆弱得如同烛火。",
      "叶文洁在一次偶然的太阳观测中推导出了惊人的猜想：太阳并非单纯的电磁屏蔽体，而可以充当一面超级电波放大器。只要以特定频段向太阳发送信号，就能借助日冕层的增益效应，将发射功率放大数亿倍，投向银河系的深处。",
      "多年之后，在雷达峰值夜班的那个寂静秋夜，叶文洁趁着设备检修的间隙，独自完成了那次未经授权的发射。八年时光在风雪中流逝，直到某天傍晚，控制台的绿色示波器突然剧烈跳动，一段来自半人马座阿尔法星的中文警告穿透了四光年的黑暗。",
      "信号清晰地重复着三句话：“不要回答！不要回答！不要回答！这个世界收到了你们的信息。如果回答，发射源将被定位，你们的文明将遭到入侵。”",
    ],
    quote: "“到这里来吧，我将帮助你们获得这个世界，我的文明已无力解决自己的问题。”",
  },
  {
    title: "第四章 宇宙闪烁与智子封锁",
    paragraphs: [
      "随着调查层层深入，名为“地球三体组织”的地下团体浮出水面。精神领袖叶文洁与降临派、拯救派、幸存派在隐秘的聚会中争论着人类的命运。而真正令汪淼感到窒息的真相，是在一次夜间观测中彻底揭晓的。",
      "在宇宙射电背景辐射的宏观尺度上，整个星空如同被调暗又调亮的巨大幕布，以精确的节拍向人类眨眼。质子被从十一维展开至二维，蚀刻成覆盖天球的超级智能电路，这就是“智子”。它们以光速穿梭于地球上的每一台粒子加速器，精准干扰每一次高能碰撞的结果。",
      "这意味着，人类在基础物理领域的探索已经被彻底锁死。无论未来几个世纪投入多少资金、建造多么庞大的对撞机，科学家们都只能得到随机噪声，无法触及物质深层的真理。而与此同时，四光年外的三体第一舰队已经启航，四百五十年后将抵达太阳系。",
      "夜空重新恢复了往日的静谧，银河像一条淡淡的轻纱横亘在天顶。史强拉了拉大衣领口，对仰望星空的汪淼说：“把你的目光从那些虚无缥缈的物理定律挪开，看看脚下的土地和身边的人。虫子从来没有被真正战胜过。”",
      "寒冬的黎明即将到来。面对远在四光年之外的舰队与无处不在的智子监视，人类第一次作为一个整体，被迫仰望星空，重新思考文明与生存的意义。",
    ],
    quote: "“是地球人与三体人的技术水平差距大呢，还是虫子与人类的技术水平差距大？”",
  },
];

const DARK_FOREST_CHAPTERS: EpubChapterDraft[] = [
  {
    title: "第一章 面壁计划与破壁人",
    paragraphs: [
      "联合国行星防御理事会（PDC）在纽约召开紧急特别会议，会场内的空气凝重得如同铅块。智子无处不在的监听让传统军事机密荡然无存，人类每一次作战会议的文稿，几乎在落笔的同时就会完整呈现在三体指挥官的屏幕上。",
      "在这场看似绝对透明的绝望战争中，唯一无法被智子窥探的角落，只剩下人类的大脑。基于这一悖论，行星防御理事会正式启动了“面壁计划”——赋予四位被选中的战略构想者至高无上的资源调动权，他们无需向任何人解释真实的战略意图，必须用层层伪装欺骗整个世界，包括自己的盟友。",
      "四位面壁者名单公布：美国前国防部长弗雷德里克·泰勒、委内瑞拉现任总统曼努尔·雷迪亚兹、英国顶尖神经生物学家比尔·希恩斯，以及一位出乎所有人意料、甚至一度试图推辞这份使命的中国社会学教授——罗辑。",
      "与此同时，潜伏在人类社会的地球三体组织也做出了针锋相对的回应。他们为每一位面壁者指派了一位“破壁人”。破壁人不需要庞大的军队，他们只需要坐在阴影里，剥开面壁者精心编织的烟雾，直抵其灵魂深处的真实意图。",
      "在离开会场的防弹轿车里，罗辑望着车窗外掠过的街景，第一次体会到权力的沉重与荒诞。他手里握着可以调动国家机器的按钮，却不知道自己究竟要向深渊发射什么。",
    ],
    quote: "当透明成为常态，深邃的思想本身便成了人类最后的堡垒。",
  },
  {
    title: "第二章 冰湖之夜的宇宙社会学",
    paragraphs: [
      "度过了一段短暂而虚幻的世外桃源生活后，庄颜与孩子被PDC冬眠带走。在漫天大雪的孤寂山谷里，罗辑独自站在结了厚冰的湖面上，终于明白自己再也无法逃避。",
      "他回想起多年前叶文洁在杨冬墓前对自己说过的那两句看似随意、却直指宇宙本质的公理——第一，生存是文明的第一需要；第二，文明不断增长和扩张，但宇宙中的物质总量保持不变。",
      "再加上两个关键的概念：猜疑链与技术爆炸。在广袤无垠的星海之间，两个相距数十光年的文明无法即时沟通，也永远无法确认对方是否抱有善意；而一个看似弱小的年轻文明，只需几百年的技术爆炸就可能反超老牌星际帝国。",
      "寒风卷起湖面的雪粉，罗辑的思维在冰面上飞速推演。如果宇宙是一座黑暗的森林，每个文明都是带枪的猎人，像幽灵般潜行于林间，连呼吸都必须小心翼翼——因为林中到处都有与他一样潜行的猎人，如果发现了别的生命，能做的只有一件事：开枪消灭之。",
      "在这片森林中，他人就是地狱，就是永恒的威胁。任何暴露自己存在的生命都将很快被消灭，这就是宇宙文明图景的终极答案。罗辑在冰面上滑倒，冰层裂开的一瞬间，那个宏伟而冷酷的咒语终于在他脑海中成形。",
    ],
    quote: "“宇宙就是一座黑暗森林，每个文明都是带枪的猎人……在这片森林中，他人就是地狱。”",
  },
  {
    title: "第三章 末日战役与水滴之死寂",
    paragraphs: [
      "两百年时光在冬眠舱外倏忽而过。人类的科技在解除了部分智子封锁的表层应用领域迎来了空前繁荣，可控核聚变让能源几乎免费，两万多艘银蓝色的恒星级战舰列阵于木星轨道，宛如一支不可战胜的星际仪仗队。",
      "当三体文明先行抵达太阳系的探测器——“水滴”出现在深空雷达上时，人类舰队几乎所有指挥官都坚信，这场跨越两个半世纪的漫长等待即将以凯旋告终。为了防止水滴自毁污染环境，全部战舰排成了密集的矩形检阅阵型，甚至关闭了部分次级防御系统。",
      "然而，当那个全反射镜面般光滑的微小金属体以不可思议的锐角划破曲率驱动尾迹、冲入联合舰队阵列时，整片星海瞬间变成了无声的炼狱。它没有释放任何高能激光或核导弹，仅仅凭借绝对光滑的强相互作用力外壳与不可思议的动能，像穿针引线般连续贯穿了一艘艘巨型战舰的燃料舱与反应堆。",
      "短短三十分钟内，两千艘恒星级战舰化作璀璨而凄惨的火球，在冰冷的宇宙真空中无声熄灭。只有提前开启深海状态加速逃离的“自然选择”号与“蓝色空间”号等极少数星舰，侥幸驶向茫茫深空。",
      "目睹这场惨烈屠杀的丁仪在生命最后一刻喊出了那句震撼太空的警告：“孩子们啊，我这两个世纪前落下的知识，你们怎么还没学会——傻孩子们，快跑啊！”",
    ],
    quote: "在绝对的维度与材料代差面前，数量堆砌的骄傲只是一阵转瞬即逝的烟花。",
  },
  {
    title: "第四章 执剑人与黑暗森林威慑",
    paragraphs: [
      "水滴封锁了太阳的电波放大功能，并朝着太阳疾驰而去，意图永久摧毁人类向宇宙广播坐标的能力。就在全人类陷入最深重的绝望、以为一切希望彻底断绝之时，罗辑乘坐着一辆简陋的雪地车，来到了荒漠深处一处不起眼的核弹掩体前。",
      "原来，早在冬眠之前，罗辑便以“恒星级核弹包裹油膜尘埃”的名义，在太阳系轨道上秘密部署了三组高精度定位核弹。它们一旦引爆，飘散的星际尘埃将在特定波段清晰勾勒出太阳与三体星系的相对坐标，成为黑暗森林里最明亮的篝火。",
      "罗辑掏出怀里的旧式手枪抵住自己的胸膛，平静地对悬浮在面前的智子宣告：只要我的生命体征消失，或者水滴越过警戒线，威慑系统就会自动触发。要么三体舰队立刻转向离开太阳系，要么两个世界一同在黑暗森林中化为灰烬。",
      "漫长的十分钟对峙后，深空中调头转向的水滴尾迹划出了一道冰冷的弧线。四光年外的三体舰队被迫改变航向，太阳系迎来了脆弱而珍贵的和平——黑暗森林威慑纪元正式开启，而罗辑手握红色开关，独自一人站在了两个文明之间的悬崖边缘。",
    ],
    quote: "跨越深渊的和平从不诞生于善意，而诞生于彼此都无法承受的代价。",
  },
];

const EDGE_BEACON_TXT = `第一章 静默轨道上的回响

联盟纪元2198年，“巡天七号”深空测绘舰在柯伊伯带外侧的暗影边缘已经孤独航行了四百二十天。

舰长陈景舟站在全息观测台前，指尖轻轻划过漆黑星图上那颗编号为K-4193的冰冷矮行星。按照航行计划，这里本应只是常规引力异常点的例行测绘站，没有轨道信标，也没有任何前哨基地。然而，就在三个小时前，全舰的被动射电阵列捕捉到了一段极其规整的脉冲信号。

“信号周期精确到毫秒，没有宇宙微波背景辐射的散射拖尾。”通讯员林遥摘下耳机，神情里透着难以置信的紧张，“舰长，这不是脉冲星，也不是自然折射。有人在向深空发送求救代码——而且用的是五十年前失联的‘先驱者号’量子密钥。”

陈景舟的呼吸微微一滞。五十年前，“先驱者号”连同舰上三百二十名开拓者在驶向比邻星航道的途中彻底失联，联盟搜寻了整整十年，最终只能在公海纪念碑上刻下全员名单。如今，这段来自死亡星域边缘的信号，却像一枚从时光深处飘回的子弹，精准击中了巡天七号的心脏。

“全舰转入一级静默航行，关闭主推进器热源泄露，释放三枚微型无人侦察机进入K-4193的背阳面。”陈景舟的声音低沉而果决，“在弄清是谁在发报之前，我们绝不能暴露自己的引擎轨迹。”

舰桥的灯光缓缓暗成幽蓝色，只剩下冷却系统低沉的嗡鸣。陈景舟凝视着屏幕边缘跳动的那道微弱波形，忽然感到一种久违的悸动——人类在无边黑暗里跋涉得越久，就越害怕真正的寂静；而当黑暗深处突然亮起一盏灯时，谁也无法抗拒靠近它的冲动。


第二章 冰原之下的环形遗迹

侦察机传回第一批高光谱雷达图时，整座指挥舱鸦雀无声。

在K-4193终年不见阳光的背阳极区，厚厚的氮冰层下方并非预想中的陨石坑，而是一座直径超过十二公里的正环形人造构造体。它的外缘呈现出完美的几何对称，表面覆盖着某种能吸收几乎全部可见光的暗银色合金，只有在引力波扫描仪的透视下，才显露出蜂巢般致密的内部廊道。

“这绝对不是人类建造的。”随舰天体物理学家周明远放大了环心区域的热力图，“看这里的能量梯度——它没有核聚变堆的余热特征，而是直接借用了这颗矮行星自转产生的潮汐剪切力。这座遗迹的历史，至少在一万两千年以上。”

更令人震惊的是，求救信号源并不在环形遗迹深处，而是位于遗迹北侧一处相对平缓的冰谷口。侦察机将光学镜头拉近，冰谷的风雪掩体下，赫然半埋着半截联盟制式的星舰逃生舱——外壳涂装早已在宇宙射线照射下褪成灰白，但舱门上模糊的编号依旧清晰可辨：PIONEER-07。

陈景舟穿上重型防寒外骨骼，带领六人登陆队乘穿梭艇降落冰原。当气密闸门在刺耳的冰裂声中被强行切开时，舱内并没有腐烂的尸骸，也没有散落的应急物资。舱壁上密密麻麻刻满了白色划痕，每一道划痕旁边都工整地标注着星历日期与一串坐标参数。

在主控台的座椅夹缝里，陈景舟找到了一枚被冰霜包裹的钛合金日志芯片。接入便携终端后，一段断断续续、夹杂着剧烈喘息与警报声的音频回荡在死寂的逃生舱里。

“如果你能听到这段录音……千万不要唤醒环心里的回声……它学会了模仿我们的声音……”


第三章 记忆晶格与深空回声

回到巡天七号的主分析室，工程团队花了整整四个小时才从严重损毁的钛合金芯片中拼凑出完整的航行日志。

五十年前，“先驱者号”在穿越一片未标注的暗物质云团时遭遇空间湍流，紧急跃迁偏离航道，意外坠落至K-4193所在的无名星域。幸存的一百一十四名船员在绝境中发现了冰层下的环形遗迹，并在遗迹外围找到了仍在微弱运转的低温能源接口。

起初，这座外星遗迹像一位慷慨的导师。当船员将便携终端接入遗迹的通信晶格时，遗迹竟然能够在几秒钟内解析人类的语言、数学公式乃至每个人的声纹记忆，并用完美的母语回答关于曲率引擎与暗能量守恒的终极难题。

“他们以为自己捡到了跨越千年的文明宝藏。”林遥翻看着日志中附带的视频片段，声音微微发颤，“但从第七个月开始，问题出现了。遗迹不再只是回答问题，它开始在舰员的私人梦境和通讯频道里，重构他们留在地球上的亲人、爱人，以及早已死去的同伴。”

周明远调出遗迹的晶格拓扑模型，脸色苍白：“这不是人工智能，这是某种以‘信息同化’为机制的星际防御网。环形结构本质上是一座巨大的记忆镜像井——任何接近并与之建立数据交换的智慧文明，都会在不知不觉中将自己的语言、逻辑、恐惧和欲望全部映射进去，最终在真假难辨的回声里放弃离开。”

日志的最后一段录像剧烈晃动。画面里，“先驱者号”的老舰长已经满头白发，他亲手切断了主舰的供能总线，带领仅剩的船员退守到北侧冰谷的逃生舱，用最后一枚高能电磁脉冲炸毁了遗迹与人类主网之间的物理桥接。

“不能把这种回声带回太阳系。”老舰长对着镜头露出疲惫却释然的微笑，“只要我们在这里守到能源耗尽，它至少学不会怎样驾驶人类的曲速星舰。”

视频戛然而止，屏幕上只剩下一片雪花噪点。


第四章 信标的归宿

警报声在午夜骤然炸响。

原本沉寂的K-4193背阳面突然亮起无数道幽蓝色的脉络，冰层下的环形遗迹仿佛从长达半个世纪的休眠中缓缓苏醒。它捕捉到了巡天七号释放的侦察机信号，并迅速学会了使用“先驱者号”的完整频段与舰长陈景舟的声纹特征，向穿梭艇发来柔和而极具蛊惑力的返航指令。

“巡天七号，这里是K-4193前哨。冰层下存有完整的第四代曲率图纸，气象条件极佳，请立刻降落对接。”

声音温和得就像陈景舟十年前牺牲在一次太阳风爆发中的老搭档。舰桥上几名年轻船员下意识地转头望向主控屏，眼神里闪过一瞬间的恍惚与动摇。

陈景舟闭了闭眼，再睁开时目光如冰原上的寒星般清澈。他大步走到主控台前，一把切断了外部语音通道的自动解码，只保留最原始的纯文本坐标流。

“全舰解除无线电接收，切换激光定向链路，启动反物质引擎超载预热。”陈景舟的声音传遍每一个舱室，“我们不会带走这里的一比特数据，但我们必须替五十年前留在冰谷里的前辈，把最后的真相带回联盟。”

巡天七号的尾部喷射出耀眼的蓝白色光焰，在无垠的黑暗中划出一道决绝的弧线，迅速脱离K-4193的引力陷阱。就在飞船即将进入曲率跃迁的前一秒，陈景舟调转了尾部的高功率定向发射阵列，将逃生舱里那枚日志芯片的加密摘要，连同K-4193已被标记为“永久静默禁区”的星图坐标，以不可篡改的引力波脉冲发往了太阳系方向。

舷窗之外，那颗藏着万年回声的矮行星重新隐没在深空的墨色里。陈景舟知道，真正的勇气从来不是在黑暗中听见最甜美的呼唤，而是在最孤独的航程里，依然选择守住人类清醒的边界。
`;

const STAR_VOYAGE_TXT = `第一章 远岸航道的起航日

星际纪元2245年春，近地轨道船坞“鹊桥七号”迎来了有史以来最安静的一次启航。

没有铺天盖地的新闻直播，也没有欢呼雀跃的送行人群。全长九百米的恒星际科考船“望舒号”静静停泊在蔚蓝星球的晨昏线上，银白色的隔热外壳反射着初升太阳的微光。它此行的目标，是距离地球三十八光年的鲸鱼座τ星外缘行星——“远岸星”。

植物学家兼随舰档案官顾星河站在生态穹顶舱里，仔细清点着三百二十七粒经过基因编辑的蓝杉种子。这些种子被密封在恒温液氮管中，一旦顺利抵达远岸星的北极冰原，它们将成为人类在太阳系之外种下的第一片森林。

“生态循环系统自检完毕，藻类反应池含氧量稳定在百分之二十点八。”舰载主控AI“舟楫”温和的声音在穹顶内响起，“顾博士，距离脱离地球引力井还有四十七分钟，舰长请你前往舰桥完成最后一次航行日志归档。”

顾星河合上样本箱，最后望了一眼舷窗外的地球。云层在太平洋上空缓缓舒展，海岸线像母亲掌心的纹路般温柔。按照新一代光帆与磁约束聚变混合推进方案，望舒号将在深空加速至光速的百分之十八，历经二十一年零四个月的漫长亚光速巡航，才能抵达远岸星的轨道。

对于留在地球上的人们来说，二十一年足以让婴儿长大成人、让青丝染上白霜；而对于望舒号上一百二十八名冬眠轮值船员而言，时间将被切割成一段段清醒与沉睡交替的漫长年轮。


第二章 暗尘带的失重信号

航行进入第九年，望舒号穿过了太阳系外缘最荒凉的本地泡暗尘带。

此时正值顾星河与机械师沈砚的轮值周期。漫长的深空巡航最容易消磨人的心智，四周除了恒定的星光，只有推进器磁喷口发出的单调嗡鸣。为了防止感官钝化，两人每天都会在失重温室里培育番茄与薄荷，观察嫩芽在人造阳光下一点点舒展。

变故发生在一个平淡无奇的周三清晨。

“舟楫”突然调高了观测舱的警报优先级。引力波干涉仪捕捉到一股极其规律的低频涟漪，源头位于飞船左舷零点四光年处的一片暗淡星际尘埃云中。

“自然天体不可能发出如此对称的谐波。”沈砚将频谱图投射在半空中，眉头紧锁，“这更像是一艘大型星舰在进行周期性姿态微调时，扰动局部时空留下的尾迹。”

顾星河迅速检索了地球深空监测网过去三十年的公开档案，却没有发现任何人类探测器曾进入这片象限。难道银河系的深处，真的存在与人类擦肩而过的远航者？

经过全舰远程表决，望舒号临时修正了百分之零点三的航向角，释放出一枚高灵敏度光谱探针，朝那片尘埃云缓缓飘去。三天后，探针传回了第一批近距观测数据，却让所有人倒吸了一口凉气。


第三章 漂流方舟上的蓝杉种子

探针的光学成像清晰地呈现在舰桥大屏幕上。

那并不是一艘外星飞船，而是一座由轻质碳纤维薄膜与太阳能光帆残骸拼接而成的巨型环形方舟。它的表面布满了微陨石撞击留下的细密孔洞，像一片在宇宙风暴中漂泊了千百年的枯叶。方舟尾部早已熄灭的散热翼片上，印着一枚顾星河再熟悉不过的古老徽章——那是二十二世纪初，由民间深空基金会发射的“逐日一号”恒星际种子库。

历史记载中，“逐日一号”在启程后第三年就因地面测控基站故障而彻底失联，没人知道它究竟飘向了何方。谁也没有想到，一百多年后，它竟凭借最初设定的引力弹弓轨道，悄无声息地漂流到了距离太阳系六光年的暗尘边缘。

沈砚操控微型工程机器人穿过破损的气闸门，进入了方舟的核心载荷舱。

令两人震撼的是，在零下两百多摄氏度的深空极寒与辐射屏蔽层保护下，方舟内部的数千个样本匣竟然完好无损。除了早已灭绝的濒危植物胚胎、海洋珊瑚基因序列和人类农业古籍的石英存储盘之外，主控制台上还循环播放着一段来自一百五十年前的全息留言。

留言者是一位白发苍苍的生态学家。她坐在阳光明媚的地球海边，微笑着说：“如果你们在遥远的星海捡到了这艘小船，请替我们把它没能亲手种下的春天，种在有光的地方。”

顾星河默默注视着屏幕，眼眶发热。他忽然意识到，人类之所以能够跨越如此残酷的星际荒原，靠的从来不只是引擎的推力，而是这份想把生命与春天带向远方的执拗。


第四章 远岸星的第一缕晨光

二十一年后，望舒号准时抵达鲸鱼座τ星外缘轨道。

历经漫长减速制动，淡蓝色的“远岸星”终于清晰地填满了全景舷窗。它有辽阔的冰盖、富含氮气的大气层，以及赤道裂谷间隐约闪烁的液态盐水湖泊。

第一批苏醒的四十六名船员穿上轻型外骨骼，降落在北纬三十二度的玄武岩台地上。凛冽而纯净的风吹过荒凉的原野，天空中那颗比太阳略暗一些的橘黄色恒星，正从冰山地平线上缓缓升起。

顾星河亲手打开了恒温液氮箱。除了从地球带来的蓝杉种子之外，他还特意将那枚从“逐日一号”漂流方舟中回收的银杏种子，一同放进了模拟远岸星土壤的玻璃温室里。

三周后，监控镜头捕捉到了令人屏息的一幕：在湿润的深色基质中，一抹极其稚嫩、却无比鲜活的翠绿嫩芽，悄然顶破了土壤，迎着三十八光年外的第一缕晨光舒展开来。

顾星河打开星际量子通讯器，向遥远的蓝色母星发出了望舒号抵达远岸星后的第一份正式日志：

“地球指挥中心，这里是望舒号。航行二十一年零四个月，全员平安。今天，我们在远岸星看见了第一片绿叶。我们不是孤航者——整片星海，正在慢慢记住春天的模样。”
`;

const DISTRIBUTED_SYSTEMS_MD = `# 分布式系统设计与实践笔记

> 本书面向高并发互联网系统的架构师与资深后端工程师，从一致性模型、共识算法、分区容错与可观测性四个维度，总结真实生产环境中的分布式系统设计方法与排障经验。

## 一、分布式系统的基石与权衡

在单机时代，函数调用要么成功、要么抛出异常，延迟几乎可以忽略。一旦业务跨越网络边界演进为多节点集群，网络分区、时钟漂移、进程重启与消息重复便不再是“小概率故障”，而是系统日常运行的默认常态。

### 1.1 CAP 定理与 PACELC 的工程落地

很多工程师把 CAP 定理简化为“三选二”，但在真实系统中，网络分区（P）无法靠主观意愿消除，真正需要做抉择的时刻**只发生在分区期间**：

- **CP 系统**：优先保证强一致性，在无法确认多数派存活时拒绝写入或降级只读（如 etcd、ZooKeeper、金融账务核心）。
- **AP 系统**：优先保证可用性，允许各分区继续独立响应并在网络恢复后执行冲突合并（如 DNS、Cassandra、购物车与动态信息流）。

而在绝大多数没有发生网络分区的平稳运行期，架构师面对的是 **PACELC 权衡**：系统在正常状态下究竟选择更低延迟（L）还是更强一致性（C）。

| 系统类型 | 分区期间取舍 | 正常期间取舍 | 典型场景 |
| :--- | :--- | :--- | :--- |
| 强一致元数据存储 | CP | Consistency | 分布式锁、服务注册中心、分片路由 |
| 高吞吐日志与检索引擎 | AP | Latency | 行为埋点、商品搜索、推荐特征缓存 |
| 金融级账本与库存中心 | CP | Consistency | 支付流水、秒杀防超卖、余额扣减 |

## 二、共识算法与复制状态机

为了让多台独立机器在面对节点宕机时依然对外表现得像一台永不宕机的可靠机器，现代分布式系统普遍采用**复制状态机（Replicated State Machine）**架构：所有写请求先经由共识协议排成完全相同的操作日志，再由各节点按相同顺序执行。

### 2.1 Raft 核心机制拆解

Raft 将复杂的共识问题清晰拆分为三个相对独立的子问题：

1. **领导者选举（Leader Election）**：节点处于 Follower、Candidate 或 Leader 三种状态，通过递增任期号（Term）与随机化选举超时机制快速收敛出唯一主节点。
2. **日志复制（Log Replication）**：Leader 接收客户端请求后追加本地日志，并行广播给所有 Follower；当包含该条目的日志被**多数派（Quorum）**持久化确认后，即可提交并应用到状态机。
3. **安全性约束（Safety）**：选举限制确保只有日志最新（Term 更大或同 Term 下 Index 更大）的节点才能当选 Leader，从而保证已提交日志永不回滚。

\`\`\`ts
interface LogEntry {
  term: number;
  index: number;
  command: string;
}

function canGrantVote(
  candidateTerm: number,
  candidateLast: LogEntry,
  voterTerm: number,
  voterLast: LogEntry
): boolean {
  if (candidateTerm < voterTerm) return false;
  if (candidateLast.term !== voterLast.term) {
    return candidateLast.term > voterLast.term;
  }
  return candidateLast.index >= voterLast.index;
}
\`\`\`

### 2.2 租约、时钟与脑裂防范

单纯依赖网络超时很难百分百杜绝“旧主复活后继续写入”的脑裂问题。在工程实践中，通常需要组合三道防线：

- **多数派写入确认**：任何写操作必须获得 \`floor(N/2) + 1\` 个节点应答。
- **Fencing Token（隔离令牌）**：每次成功选主单调递增，下游存储拒绝携带过期令牌的写入。
- **租约续期与时钟偏移预算**：将最大允许时钟偏移纳入租约超时公式，确保旧主在新主上任前主动退位。

## 三、数据分片、幂等与流量治理

当单表规模突破数亿行、单节点磁盘或 CPU 到达天花板时，水平分片（Sharding）是必然选择。

### 3.1 分片键选择与热点打散

优秀的分片键应当同时满足**高基数**与**查询局部性**两个目标。例如订单系统通常以 \`user_id\` 作为分片键，确保同一用户的订单列表可以在单分片内高效索引；而对于明星热点商品库存，则可进一步引入**逻辑桶拆分**，将单一热点行分散到多个子桶中异步聚合。

### 3.2 端到端幂等设计

在超时重试、消息队列重复投递和客户端狂点的叠加下，下游接口必须默认假设**同一笔请求会被执行多次**。

- 为每次写操作分配全局唯一的业务幂等号（Idempotency-Key），写入与状态变更放在同一数据库事务内原子提交。
- 下游调用遵循“先落盘业务流水、再更新缓存或发事件”的原则，配合事务性发件箱（Outbox Pattern）消除双写不一致。

## 四、可观测性、演练与故障恢复

系统是否真正高可用，不能靠架构图上的箭头来承诺，而要靠灰度验证、混沌演练和完善的可观测性来检验。

### 4.1 RED 指标与结构化链路追踪

每个对外服务都应统一暴露 **Rate（请求速率）**、**Errors（错误率）** 与 **Duration（延迟分布）** 三大黄金指标，并强制所有 RPC 与消息队列透传 \`traceId\`。定位线上长尾延迟时，优先查看 P99 分位与慢调用依赖拓扑，避免被平均值掩盖局部雪崩。

### 4.2 混沌工程检查清单

- 随机关闭一个只读副本，验证流量自动摘除且无报错泄漏。
- 注入 150ms 跨机房网络延迟，检查熔断器、重试退避与超时预算是否合理收敛。
- 模拟主库切换与消息积压，验证限流降级开关能否在 30 秒内稳住核心链路。
`;

const FRONTEND_ENGINEERING_MD = `# 现代前端工程化指南

> 本书面向构建复杂中大型 Web 应用的全栈与前端工程师，围绕构建工具链、组件架构、性能治理、类型安全与端到端质量保障，提炼可直接复用于现代 Next.js 与 React 项目的工程化体系。

## 一、现代前端工程化的演进全景

过去十年间，前端应用已经从“页面动效脚本”演进为承载企业核心业务的复杂软件工程系统。模块数量从几十个跃升至数千个，团队规模跨越多个职能小组，工程化能力的高低直接决定了研发交付效率与线上体验上限。

### 1.1 构建链路与模块边界

现代前端构建体系围绕三大目标持续演进：

1. **冷启动极速反馈**：开发态采用原生 ESM 按需编译与热更新（HMR），避免每次修改都重新打包整个仓库。
2. **生产产物最小化与缓存友好**：通过路由级代码分割（Code Splitting）、内容哈希指纹与 Tree Shaking，将首屏加载体积控制在合理区间。
3. **服务端与客户端边界清晰**：在 Next.js App Router 等现代框架中，默认优先使用服务端组件（RSC）处理数据读取与静态渲染，仅在需要交互状态、浏览器 API 或事件监听的叶节点声明 \`"use client"\`。

| 工程维度 | 常见隐患 | 推荐实践 |
| :--- | :--- | :--- |
| 状态管理 | 全局 Store 泛滥导致无关组件频繁重渲染 | 服务端状态直连 RSC / Query，局部交互态收敛至就近组件 |
| 样式体系 | 内联样式与散乱 CSS 引发主题切换困难 | 设计令牌（Design Tokens）+ 原子化 CSS 类统一视觉规范 |
| 类型契约 | 接口返回 \`any\` 导致运行时隐蔽崩溃 | 前后端共享核心 DTO 类型，运行时边界显式校验 |

## 二、React 组件架构与渲染性能

高性能的 React 界面并不依赖盲目堆砌 \`useMemo\` 和 \`useCallback\`，而取决于**合理的组件树切分**与**稳定的状态归属**。

### 2.1 状态下沉与组合优于透传

将仅服务于局部表单弹窗的输入框状态留在页面顶层，会导致整页大表格在每次按键时反复执行 Reconciliation。通过提取独立子组件或将频繁变化的状态下沉到真正消费它的区域，就能以极低成本消除无效渲染。

对于跨层级共享且变化频率较低的业务上下文（例如当前登录用户主题与权限集合），应将“状态值”与“派发动作（Dispatch）”拆分到不同的 Context 中，避免只触发写入的按钮组件因状态变化而被迫重新渲染。

### 2.2 大型列表与阅读体验优化

面对数百本书目卡片或长篇电子书章节渲染，常见优化手段包括：

- **分页与游标加载**：列表页采用服务端分页与条件索引，避免一次性传输数千条 JSON。
- **长列表虚拟化**：当单次视图需要渲染超过 200 个等高列表项时，只挂载视口上下缓冲区的 DOM 节点。
- **阅读偏好与无抖动同步**：将字号、行距与主题偏好持久化至 \`localStorage\` 或 Cookie，防止页面刷新时出现日间到夜间的闪烁跳变。

\`\`\`tsx
interface ReaderThemeState {
  fontSize: number;
  lineHeight: number;
  theme: "light" | "sepia" | "dark";
}

export function applyReaderVariables(el: HTMLElement, prefs: ReaderThemeState) {
  el.style.setProperty("--reader-font-size", \`\${prefs.fontSize}px\`);
  el.style.setProperty("--reader-line-height", String(prefs.lineHeight));
  el.dataset.theme = prefs.theme;
}
\`\`\`

## 三、文件上传、多格式解析与安全边界

在电子书与内容管理系统中，前端与后端共同构建了第一道安全与体验防线。

### 3.1 大文件流式处理与隔离存储

- 电子书原始二进制文件应存放在非静态直读目录（如 \`data/books/\`），所有下载与在线阅读请求必须统一经过鉴权与可见性校验。
- 封面与缩略图单独存放于受控静态目录，未上传封面时通过统一的渐变书封组件兜底，避免 404 破图破坏版面节奏。

### 3.2 富文本渲染防 XSS 清单

- 永远不要直接将未经清洗的用户 HTML 或未净化 EPUB 章节通过不安全方式插入 DOM。
- 对 Markdown 与 EPUB HTML 统一移除 \`<script>\`、\`<style>\`、\`on*\` 事件属性与 \`javascript:\` 协议链接，同时剥离内联 \`style\` 属性以确保护眼与夜间主题稳定生效。

## 四、分层测试与发布前验收闭环

可靠的前端工程化需要金字塔式的自动化验证体系：

1. **静态类型检查**：在提交与 CI 阶段运行 \`tsc --noEmit\`，捕获接口字段遗漏与空值引用问题。
2. **单元与集成测试（Vitest）**：验证纯函数解析器、权限判定逻辑与数据库事务约束。
3. **端到端验收（Playwright）**：在真实浏览器中跑通登录、上传、阅读进度恢复与跨账号权限隔离场景，确保交付的不只是“能编译通过的代码”，而是“真正可用的产品”。
`;

const INTERNAL_ROADMAP_MD = `# 内部策划案：2027 科幻出版路线图

> **密级：内部机密（仅编辑部与管理层可见）**
> 本规划案汇总 2027 年度科幻文学重点选题布局、独家数字版权采购清单与跨媒介衍生计划，严禁外传。

## 一、年度选题矩阵与核心定位

2027 年，编辑部将围绕“硬科幻回归”与“近未来社会寓言”两条主线，构建覆盖长篇原创、中短篇合集与引进版经典的三层产品矩阵。

### 1.1 Q1–Q4 重点书目排期

| 季度 | 重点选题方向 | 目标体量 | 预计渠道策略 |
| :--- | :--- | :--- | :--- |
| Q1 | 深空探测与航天现实主义长篇 | 12 部重磅新书 | 纸电同步首发 + 签售直播 |
| Q2 | AI 伦理与近未来都市悬疑 | 15 部潜力新作 | 电子书平台限时独家授权 |
| Q3 | 银河史诗与经典系列再版 | 8 套典藏丛书 | 精装函套 + 读者会员专享 |
| Q4 | 青年科幻作家扶持计划合集 | 20 部中短篇集 | 线下科幻大会联合发布 |

## 二、数字版权与分级授权策略

为平衡读者增长与高价值核心作者的收益，2027 年数字发行将全面引入精细化分级可见性机制：

- **公开书库（PUBLIC）**：面向全平台所有注册读者开放，主打经典代表作与新书试读章节，承担引流与口碑扩散任务。
- **定向授权（RESTRICTED）**：针对签约年费会员与高校科幻社团开放独家译本与作者签名电子版，通过账号级白名单精准管控。
- **内部审阅稿（PRIVATE）**：所有未上市选题策划案、三校清样与市场测算报告严格限定在管理员权限内流转。

## 三、宣发节奏与衍生联动

1. **春季深空主题书单**：联合国内天文馆推出线下观星读书会，将航天科普与科幻小说阅读打通。
2. **秋季长篇科幻阅读季**：上线专题阅读页与作者在线共读活动，配套书签、金句摘录与阅读打卡激励体系。
3. **有声与视觉图鉴联动**：为头部硬核科幻与历史科普书目定制专属视觉封面及高精度电子图版，全面提升线上阅读沉浸感。

## 四、关键里程碑与风控要点

- 每月末召开版权评审会，核查引进版书号的合规进度与译稿质量抽检结果。
- 数字平台上线前必须完成跨账号权限隔离回归测试，确保受限书目与内部资料绝不发生越权访问。
`;

function cleanStorageForDb(
  db: ReturnType<typeof getDb>,
  cleanOrphansIfDefault: boolean
): void {
  const existingBooks = db
    .prepare("SELECT file_path, cover_path FROM books")
    .all() as { file_path: string | null; cover_path: string | null }[];
  const existingSeries = db
    .prepare("SELECT cover_path FROM series")
    .all() as { cover_path: string | null }[];

  for (const row of existingBooks) {
    deleteBookFile(row.file_path);
    deleteCoverFile(row.cover_path);
  }
  for (const row of existingSeries) {
    deleteCoverFile(row.cover_path);
  }

  withTransaction(db, () => {
    db.exec("DELETE FROM reading_notes");
    db.exec("DELETE FROM reading_progress");
    db.exec("DELETE FROM shelf_items");
    db.exec("DELETE FROM book_user_access");
    db.exec("DELETE FROM sessions");
    db.exec("DELETE FROM books");
    db.exec("DELETE FROM series");
    db.exec("DELETE FROM categories");
    db.exec("DELETE FROM users");
  });

  if (cleanOrphansIfDefault) {
    const booksDir = path.resolve(process.cwd(), "data", "books");
    if (fs.existsSync(booksDir)) {
      for (const entry of fs.readdirSync(booksDir)) {
        const full = path.join(booksDir, entry);
        if (fs.statSync(full).isFile()) {
          fs.unlinkSync(full);
        }
      }
    }
    const coversDir = path.resolve(process.cwd(), "public", "uploads", "covers");
    if (fs.existsSync(coversDir)) {
      for (const entry of fs.readdirSync(coversDir)) {
        const full = path.join(coversDir, entry);
        if (fs.statSync(full).isFile()) {
          fs.unlinkSync(full);
        }
      }
    }
  }
}

export async function runSeed(options?: SeedOptions): Promise<SeedSummary> {
  const db = getDb(options?.dbPath);
  const userCountRow = db.prepare("SELECT COUNT(*) AS cnt FROM users").get() as {
    cnt: number;
  };

  if (userCountRow.cnt > 0 && !options?.reset) {
    return {
      skipped: true,
      users: userCountRow.cnt,
      categories: 0,
      series: 0,
      books: 0,
      shelfItems: 0,
      progress: 0,
      notes: 0,
      bookIds: {},
    };
  }

  if (options?.reset || userCountRow.cnt > 0) {
    cleanStorageForDb(db, !options?.dbPath);
  }

  const now = nowIso();

  // 1. Seed 3 users
  const insertUser = db.prepare(
    `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const userSpecs = [
    {
      username: "admin",
      displayName: "系统管理员",
      email: "admin@ebook.local",
      password: "admin123",
      role: "ADMIN",
    },
    {
      username: "reader1",
      displayName: "林墨轩",
      email: "reader1@ebook.local",
      password: "reader123",
      role: "USER",
    },
    {
      username: "reader2",
      displayName: "苏晚晴",
      email: "reader2@ebook.local",
      password: "reader123",
      role: "USER",
    },
  ];

  const userIds: Record<string, number> = {};
  withTransaction(db, () => {
    for (const u of userSpecs) {
      const res = insertUser.run(
        u.username,
        u.displayName,
        u.email,
        hashPassword(u.password),
        u.role,
        "ACTIVE",
        now,
        now
      );
      userIds[u.username] = Number(res.lastInsertRowid);
    }
  });

  const adminId = userIds.admin;
  const reader1Id = userIds.reader1;
  const reader2Id = userIds.reader2;

  // 2. Seed 3-level categories
  const insertCategory = db.prepare(
    `INSERT INTO categories (name, slug, parent_id, sort_order, description, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const catIds: Record<string, number> = {};

  withTransaction(db, () => {
    const topCategories = [
      { name: "文学小说", slug: "literature", sortOrder: 1, desc: "涵盖科幻、悬疑、推理与经典文学作品" },
      { name: "计算机科学", slug: "cs", sortOrder: 2, desc: "涵盖系统架构、后端工程与现代前端技术" },
      { name: "人文社科", slug: "humanities", sortOrder: 3, desc: "涵盖历史地理、文明演进与传记图鉴" },
    ];
    for (const c of topCategories) {
      const res = insertCategory.run(c.name, c.slug, null, c.sortOrder, c.desc, now);
      catIds[c.slug] = Number(res.lastInsertRowid);
    }

    const childCategories = [
      { name: "科幻小说", slug: "sci-fi", parent: "literature", sortOrder: 1, desc: "硬科幻、宇宙社会学与深空探索小说" },
      { name: "悬疑推理", slug: "mystery", parent: "literature", sortOrder: 2, desc: "逻辑推演、悬疑案件与内部策划档案" },
      { name: "系统架构", slug: "architecture", parent: "cs", sortOrder: 1, desc: "分布式系统、高并发架构与稳定性工程" },
      { name: "前端工程", slug: "frontend", parent: "cs", sortOrder: 2, desc: "React、Next.js 与现代 Web 工程化实践" },
      { name: "历史传记", slug: "history", parent: "humanities", sortOrder: 1, desc: "古代文明、丝绸之路与历史地理图鉴" },
    ];
    for (const c of childCategories) {
      const res = insertCategory.run(
        c.name,
        c.slug,
        catIds[c.parent],
        c.sortOrder,
        c.desc,
        now
      );
      catIds[c.slug] = Number(res.lastInsertRowid);
    }
  });

  // 3. Seed 2 Series with generated covers
  const threeBodySeriesCover = saveCoverBuffer(
    generateCoverPng({
      top: [15, 28, 56],
      bottom: [28, 63, 108],
      accent: [96, 195, 255],
      motif: "orbit",
    }),
    "png"
  );

  const csSeriesCover = saveCoverBuffer(
    generateCoverPng({
      top: [20, 36, 46],
      bottom: [13, 74, 88],
      accent: [245, 158, 11],
      motif: "grid",
    }),
    "png"
  );

  const insertSeries = db.prepare(
    `INSERT INTO series (title, slug, description, cover_path, publisher, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const seriesIds: Record<string, number> = {};

  withTransaction(db, () => {
    const s1 = insertSeries.run(
      "《三体典藏系列》",
      "three-body-collection",
      "收录刘慈欣长篇科幻代表作《三体》与《黑暗森林》精校电子版，完整呈现从红岸基地到黑暗森林威慑的宏大宇宙图景。",
      threeBodySeriesCover,
      "重庆出版社",
      now,
      now
    );
    seriesIds["three-body-collection"] = Number(s1.lastInsertRowid);

    const s2 = insertSeries.run(
      "《计算机系统精讲》",
      "cs-systems-series",
      "面向中高级软件工程师的系统化技术丛书，涵盖分布式架构、高可用设计与现代前端工程化实践。",
      csSeriesCover,
      "人民邮电出版社",
      now,
      now
    );
    seriesIds["cs-systems-series"] = Number(s2.lastInsertRowid);
  });

  // 4. Build and validate real files for all 8 books
  const threeBodyCoverPng = generateCoverPng({
    top: [10, 20, 44],
    bottom: [24, 68, 114],
    accent: [110, 210, 255],
    motif: "orbit",
  });
  const threeBodyEpubBuf = await buildEpubBuffer({
    title: "《三体》",
    author: "刘慈欣",
    publisher: "重庆出版社",
    publishDate: "2008-01-01",
    isbn: "9787536692930",
    summary:
      "文化大革命如火如荼的同时，科学家接连遭遇离奇变故，纳米物理学家汪淼与刑警史强一同深入调查，意外揭开地球文明与四光年外三体文明之间波澜壮阔的生存史诗。",
    coverPng: threeBodyCoverPng,
    chapters: THREE_BODY_CHAPTERS,
  });
  const parsedThreeBody = await parseEpubBuffer(threeBodyEpubBuf);
  if (!parsedThreeBody.metadata.coverBuffer || parsedThreeBody.chapters.length < 3) {
    throw new Error("Seed EPUB verification failed for 《三体》");
  }

  const darkForestCoverPng = generateCoverPng({
    top: [28, 16, 24],
    bottom: [112, 34, 42],
    accent: [242, 169, 92],
    motif: "horizon",
  });
  const darkForestEpubBuf = await buildEpubBuffer({
    title: "《黑暗森林》",
    author: "刘慈欣",
    publisher: "重庆出版社",
    publishDate: "2008-05-01",
    isbn: "9787536693968",
    summary:
      "面对四光年外步步逼近的三体舰队与无处不在的智子监视，人类启动绝密的“面壁计划”，社会学教授罗辑在冰湖之夜推演出宇宙社会学的终极法则。",
    coverPng: darkForestCoverPng,
    chapters: DARK_FOREST_CHAPTERS,
  });
  const parsedDarkForest = await parseEpubBuffer(darkForestEpubBuf);
  if (!parsedDarkForest.metadata.coverBuffer || parsedDarkForest.chapters.length < 3) {
    throw new Error("Seed EPUB verification failed for 《黑暗森林》");
  }

  const edgeBeaconTxtBuf = Buffer.from(`\uFEFF${EDGE_BEACON_TXT}`, "utf8");
  const starVoyageTxtBuf = Buffer.from(STAR_VOYAGE_TXT, "utf8");
  const distributedMdBuf = Buffer.from(DISTRIBUTED_SYSTEMS_MD, "utf8");
  const frontendMdBuf = Buffer.from(FRONTEND_ENGINEERING_MD, "utf8");
  const silkRoadPdfBuf = await buildSilkRoadPdf();
  const parsedSilkRoadPdf = await parsePdfBuffer(silkRoadPdfBuf);
  if (parsedSilkRoadPdf.totalPages !== 4) {
    throw new Error("Seed PDF verification failed for 《长安与丝绸之路：历史图鉴》");
  }
  const internalRoadmapMdBuf = Buffer.from(INTERNAL_ROADMAP_MD, "utf8");

  interface SeedBookSpec {
    key: string;
    title: string;
    subtitle: string | null;
    author: string;
    rating: number;
    publisher: string;
    publishDate: string;
    isbn: string;
    format: BookFormat;
    readStatus: BookReadStatus;
    tags: string[];
    categorySlug: string;
    seriesSlug: string | null;
    seriesOrder: number | null;
    summary: string;
    buffer: Buffer;
    ext: string;
    coverPng?: Buffer;
    coverSource: "EPUB" | "GENERATED";
    visibility: BookVisibility;
    allowedUsers: number[];
  }

  const bookSpecs: SeedBookSpec[] = [
    {
      key: "three-body",
      title: "《三体》",
      subtitle: "三体典藏系列 · 卷一",
      author: "刘慈欣",
      rating: 9.5,
      publisher: "重庆出版社",
      publishDate: "2008-01-01",
      isbn: "9787536692930",
      format: "EPUB",
      readStatus: "READING",
      tags: ["科幻", "硬科幻", "雨果奖"],
      categorySlug: "sci-fi",
      seriesSlug: "three-body-collection",
      seriesOrder: 1,
      summary:
        "文化大革命如火如荼的同时，科学家接连遭遇离奇变故，纳米物理学家汪淼与刑警史强一同深入调查，意外揭开地球文明与四光年外三体文明之间波澜壮阔的生存史诗。",
      buffer: threeBodyEpubBuf,
      ext: "epub",
      coverPng: parsedThreeBody.metadata.coverBuffer,
      coverSource: "EPUB",
      visibility: "PUBLIC",
      allowedUsers: [],
    },
    {
      key: "dark-forest",
      title: "《黑暗森林》",
      subtitle: "三体典藏系列 · 卷二",
      author: "刘慈欣",
      rating: 9.6,
      publisher: "重庆出版社",
      publishDate: "2008-05-01",
      isbn: "9787536693968",
      format: "EPUB",
      readStatus: "SHELVED",
      tags: ["科幻", "宇宙社会学", "长篇"],
      categorySlug: "sci-fi",
      seriesSlug: "three-body-collection",
      seriesOrder: 2,
      summary:
        "面对四光年外步步逼近的三体舰队与无处不在的智子监视，人类启动绝密的“面壁计划”，社会学教授罗辑在冰湖之夜推演出宇宙社会学的终极法则。",
      buffer: darkForestEpubBuf,
      ext: "epub",
      coverPng: parsedDarkForest.metadata.coverBuffer,
      coverSource: "EPUB",
      visibility: "PUBLIC",
      allowedUsers: [],
    },
    {
      key: "edge-beacon",
      title: "《边缘信标：深空调查手记》",
      subtitle: "巡天七号柯伊伯带绝密航行日志",
      author: "陈景舟",
      rating: 8.8,
      publisher: "新星出版社",
      publishDate: "2022-09-15",
      isbn: "9787513349123",
      format: "TXT",
      readStatus: "READING",
      tags: ["科幻", "太空歌剧", "独家授权"],
      categorySlug: "sci-fi",
      seriesSlug: null,
      seriesOrder: null,
      summary:
        "深空测绘舰“巡天七号”在柯伊伯带外侧捕捉到五十年前失联星舰的量子求救信号。循迹深入永夜矮行星冰原后，一座万年环形记忆遗迹与尘封的真相缓缓浮现。",
      buffer: edgeBeaconTxtBuf,
      ext: "txt",
      coverPng: generateCoverPng({
        top: [8, 34, 46],
        bottom: [17, 94, 102],
        accent: [72, 232, 214],
        motif: "beacon",
      }),
      coverSource: "GENERATED",
      visibility: "RESTRICTED",
      allowedUsers: [reader1Id],
    },
    {
      key: "star-voyage",
      title: "《星海孤航：远岸档案》",
      subtitle: "望舒号恒星际育种科考纪实",
      author: "顾星河",
      rating: 8.6,
      publisher: "译林出版社",
      publishDate: "2023-04-10",
      isbn: "9787544795128",
      format: "TXT",
      readStatus: "UNREAD",
      tags: ["科幻", "星际探险", "专属书单"],
      categorySlug: "sci-fi",
      seriesSlug: null,
      seriesOrder: null,
      summary:
        "恒星际科考船“望舒号”携带着人类文明的植物种子驶向三十八光年外的远岸星，在长达二十一年的深空孤航中，意外与一百五十年前失联的民间漂流方舟重逢。",
      buffer: starVoyageTxtBuf,
      ext: "txt",
      coverPng: generateCoverPng({
        top: [24, 20, 66],
        bottom: [64, 52, 138],
        accent: [196, 181, 253],
        motif: "nebula",
      }),
      coverSource: "GENERATED",
      visibility: "RESTRICTED",
      allowedUsers: [reader2Id],
    },
    {
      key: "distributed-systems",
      title: "《分布式系统设计与实践笔记》",
      subtitle: "计算机系统精讲 · 卷 1",
      author: "周明远",
      rating: 9.1,
      publisher: "电子工业出版社",
      publishDate: "2024-03-01",
      isbn: "9787121474102",
      format: "MD",
      readStatus: "READ",
      tags: ["分布式", "后端", "架构设计"],
      categorySlug: "architecture",
      seriesSlug: "cs-systems-series",
      seriesOrder: 1,
      summary:
        "从 CAP/PACELC 权衡、Raft 复制状态机到水平分片幂等与混沌工程演练，系统沉淀高并发生产系统的分布式架构设计与排障方法论。",
      buffer: distributedMdBuf,
      ext: "md",
      coverPng: generateCoverPng({
        top: [16, 32, 54],
        bottom: [30, 74, 118],
        accent: [251, 191, 36],
        motif: "grid",
      }),
      coverSource: "GENERATED",
      visibility: "PUBLIC",
      allowedUsers: [],
    },
    {
      key: "frontend-engineering",
      title: "《现代前端工程化指南》",
      subtitle: "计算机系统精讲 · 卷 2",
      author: "沈知行",
      rating: 8.9,
      publisher: "人民邮电出版社",
      publishDate: "2024-06-18",
      isbn: "9787115637891",
      format: "MD",
      readStatus: "UNREAD",
      tags: ["前端", "React", "工程化"],
      categorySlug: "frontend",
      seriesSlug: "cs-systems-series",
      seriesOrder: 2,
      summary:
        "聚焦 Next.js App Router、React 渲染性能优化、多格式内容安全清洗与分层自动化验收闭环，提炼现代大型 Web 前端工程落地手册。",
      buffer: frontendMdBuf,
      ext: "md",
      coverPng: generateCoverPng({
        top: [18, 56, 78],
        bottom: [34, 108, 124],
        accent: [244, 114, 182],
        motif: "nodes",
      }),
      coverSource: "GENERATED",
      visibility: "RESTRICTED",
      allowedUsers: [reader1Id],
    },
    {
      key: "silk-road-atlas",
      title: "《长安与丝绸之路：历史图鉴》",
      subtitle: "唐代都会格局与陆海商路视觉复原",
      author: "王景行",
      rating: 8.7,
      publisher: "中华书局",
      publishDate: "2021-11-20",
      isbn: "9787101152991",
      format: "PDF",
      readStatus: "READ",
      tags: ["历史", "丝绸之路", "唐代"],
      categorySlug: "history",
      seriesSlug: null,
      seriesOrder: null,
      summary:
        "以四幅高精度历史图版呈现唐代长安一百零八坊城市规划、陆上丝绸之路绿洲廊道节点、商队贸易年表与东西方文明交流矩阵。",
      buffer: silkRoadPdfBuf,
      ext: "pdf",
      coverPng: generateCoverPng({
        top: [68, 30, 18],
        bottom: [158, 92, 34],
        accent: [247, 215, 148],
        motif: "arch",
      }),
      coverSource: "GENERATED",
      visibility: "PUBLIC",
      allowedUsers: [],
    },
    {
      key: "internal-roadmap",
      title: "《内部策划案：2027科幻出版路线图》",
      subtitle: "机密选题规划与版权排期方案",
      author: "编辑部",
      rating: 8.0,
      publisher: "内部资料室",
      publishDate: "2026-11-01",
      isbn: "9787000000001",
      format: "MD",
      readStatus: "UNREAD",
      tags: ["内部资料", "机密"],
      categorySlug: "mystery",
      seriesSlug: null,
      seriesOrder: null,
      summary:
        "2027 年度科幻文学重点出版选题矩阵、Q1–Q4 版权采购节奏、数字分级授权策略与宣发衍生预算评估（仅管理员可见）。",
      buffer: internalRoadmapMdBuf,
      ext: "md",
      coverPng: generateCoverPng({
        top: [42, 14, 22],
        bottom: [92, 24, 38],
        accent: [248, 113, 113],
        motif: "classified",
      }),
      coverSource: "GENERATED",
      visibility: "PRIVATE",
      allowedUsers: [],
    },
  ];

  const insertBook = db.prepare(
    `INSERT INTO books (
       public_id, title, subtitle, author, rating, publisher, publish_date, isbn,
       format, read_status, tags_json, category_id, series_id, series_order,
       summary, file_path, file_size, cover_path, cover_source, visibility,
       uploaded_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertAccess = db.prepare(
    `INSERT INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)`
  );

  const bookIds: Record<string, number> = {};

  withTransaction(db, () => {
    for (const b of bookSpecs) {
      const savedBook = saveBookBuffer(b.buffer, b.ext);
      const coverPath = b.coverPng ? saveCoverBuffer(b.coverPng, "png") : null;
      const res = insertBook.run(
        crypto.randomUUID(),
        b.title,
        b.subtitle,
        b.author,
        b.rating,
        b.publisher,
        b.publishDate,
        b.isbn,
        b.format,
        b.readStatus,
        JSON.stringify(b.tags),
        catIds[b.categorySlug] ?? null,
        b.seriesSlug ? seriesIds[b.seriesSlug] ?? null : null,
        b.seriesOrder,
        b.summary,
        savedBook.relativePath,
        savedBook.fileSize,
        coverPath,
        b.coverSource,
        b.visibility,
        adminId,
        now,
        now
      );
      const bookId = Number(res.lastInsertRowid);
      bookIds[b.key] = bookId;

      if (b.visibility === "RESTRICTED") {
        for (const uid of b.allowedUsers) {
          insertAccess.run(bookId, uid, now);
        }
      }
    }
  });

  // 5. Seed initial shelf items, reading progress & reading notes for reader1
  const insertShelf = db.prepare(
    `INSERT INTO shelf_items (user_id, book_id, status, added_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  const insertProgress = db.prepare(
    `INSERT INTO reading_progress (user_id, book_id, progress_percent, location_json, last_read_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  const insertNote = db.prepare(
    `INSERT INTO reading_notes (user_id, book_id, type, location_json, selected_text, content, color, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const threeBodyChapter2 = parsedThreeBody.chapters[1];
  const threeBodyChapter1 = parsedThreeBody.chapters[0];
  const edgeBeaconChapter1 = {
    index: 0,
    id: "txt-ch-0",
    title: "第一章 静默轨道上的回响",
  };

  withTransaction(db, () => {
    insertShelf.run(reader1Id, bookIds["three-body"], "READING", now, now);
    insertShelf.run(reader1Id, bookIds["dark-forest"], "WANT_TO_READ", now, now);
    insertShelf.run(reader1Id, bookIds["edge-beacon"], "READING", now, now);
    insertShelf.run(reader1Id, bookIds["distributed-systems"], "FINISHED", now, now);

    insertProgress.run(
      reader1Id,
      bookIds["three-body"],
      35,
      JSON.stringify({
        chapterIndex: 1,
        chapterId: threeBodyChapter2.id,
        scrollRatio: 0.42,
        lastChapterTitle: threeBodyChapter2.title,
      }),
      now
    );

    insertProgress.run(
      reader1Id,
      bookIds["edge-beacon"],
      20,
      JSON.stringify({
        chapterIndex: 0,
        chapterId: edgeBeaconChapter1.id,
        scrollRatio: 0.28,
        lastChapterTitle: edgeBeaconChapter1.title,
      }),
      now
    );

    insertNote.run(
      reader1Id,
      bookIds["three-body"],
      "HIGHLIGHT",
      JSON.stringify({
        chapterIndex: 0,
        chapterId: threeBodyChapter1.id,
        scrollRatio: 0.45,
        lastChapterTitle: threeBodyChapter1.title,
      }),
      "“宇宙将为你闪烁。”——当自然规律不再保持恒定，理性的基石也将随之震颤。",
      "全书核心悬念的第一次伏笔：连自然规律本身都可能被干预。",
      "YELLOW",
      now,
      now
    );

    insertNote.run(
      reader1Id,
      bookIds["three-body"],
      "BOOKMARK",
      JSON.stringify({
        chapterIndex: 1,
        chapterId: threeBodyChapter2.id,
        scrollRatio: 0.42,
        lastChapterTitle: threeBodyChapter2.title,
      }),
      null,
      "读到三体游戏恒乱纪元设定，下次从第三章红岸基地继续。",
      "BLUE",
      now,
      now
    );

    insertNote.run(
      reader1Id,
      bookIds["edge-beacon"],
      "NOTE",
      JSON.stringify({
        chapterIndex: 0,
        chapterId: edgeBeaconChapter1.id,
        scrollRatio: 0.28,
        lastChapterTitle: edgeBeaconChapter1.title,
      }),
      "有人在向深空发送求救代码——而且用的是五十年前失联的“先驱者号”量子密钥。",
      "这个开场设定太抓人了，重点留意K-4193矮行星背阳面的侦察结果。",
      "GREEN",
      now,
      now
    );
  });

  return {
    skipped: false,
    users: userSpecs.length,
    categories: 8,
    series: 2,
    books: bookSpecs.length,
    shelfItems: 4,
    progress: 2,
    notes: 3,
    bookIds,
  };
}

const isCliEntry =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCliEntry) {
  runSeed({ reset: process.argv.includes("--reset") })
    .then((summary) => {
      if (summary.skipped) {
        console.log("Database already seeded; skipping (pass --reset to re-seed).");
      } else {
        console.log(
          `Seed complete: ${summary.users} users, ${summary.categories} categories, ${summary.series} series, ${summary.books} books, ${summary.shelfItems} shelf items, ${summary.progress} progress records, ${summary.notes} notes.`
        );
      }
    })
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}

