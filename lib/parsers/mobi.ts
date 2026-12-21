import fs from "node:fs";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import type { Document, Element, Node } from "@xmldom/xmldom";
import type {
  EbookChapter,
  ParsedEbookContent,
  ParsedEbookMetadata,
} from "../types";

const MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_FAST_COVER_BYTES = 10 * 1024 * 1024;
const PALM_DOC_HEADER_LEN = 16;

const ALLOWED_MOBI_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "span",
  "br",
  "hr",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "figure",
  "figcaption",
  "img",
  "a",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "sub",
  "sup",
  "small",
  "mark",
  "cite",
  "q",
  "abbr",
]);

const DROP_MOBI_TAGS = new Set([
  "script",
  "style",
  "link",
  "meta",
  "iframe",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "base",
  "noscript",
  "template",
  "canvas",
  "svg",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);

interface PalmHeaderInfo {
  dbName: string;
  magic: string;
  numRecords: number;
  recordOffsets: number[];
}

interface MobiRecord0Info {
  compression: number;
  textLength: number;
  textRecordCount: number;
  encryptionType: number;
  mobiMagic: string;
  headerLength: number;
  fileVersion: number;
  fdstIndex: number;
  extraRecordDataFlags: number;
  encoding: number;
  firstImageIndex: number;
  fullName: string;
  hasExth: boolean;
  exthMap: Map<number, Buffer>;
}

export interface MobiMetadataPreview {
  metadata: ParsedEbookMetadata;
  hasEmbeddedCover: boolean;
  isDrmProtected: boolean;
}

function decodeBufferText(buf: Buffer, encoding: number): string {
  if (encoding === 65001) {
    return buf.toString("utf8");
  }
  if (encoding === 1252) {
    return buf.toString("latin1");
  }
  return buf.toString("utf8");
}

function detectRasterMime(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return { mime: "image/gif", ext: "gif" };
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

function normalizeMobiDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const isoMatch = trimmed.match(/^(\d{4}(?:-\d{2}(?:-\d{2})?)?)/);
  if (isoMatch) return isoMatch[1];
  // Handle YYYYMMDD compact date
  const compact = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  return trimmed;
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function stripHtmlTags(raw: string): string {
  return normalizeWhitespace(
    raw
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
  );
}

function parsePalmHeader(headBytes: Buffer): PalmHeaderInfo {
  if (headBytes.length < 86) {
    throw new Error("无法解析 MOBI 文件：文件头不完整");
  }

  const dbName = headBytes
    .subarray(0, 32)
    .toString("latin1")
    .replace(/\0.*$/, "")
    .trim();
  const magic = headBytes.subarray(60, 68).toString("ascii");
  if (magic !== "BOOKMOBI" && magic !== "TEXtREAd") {
    throw new Error("无法解析 MOBI 文件：不是有效的 PalmDB/MOBI 格式");
  }

  const numRecords = headBytes.readUInt16BE(76);
  if (numRecords < 2) {
    throw new Error("无法解析 MOBI 文件：记录数量异常");
  }

  const tableEnd = 78 + numRecords * 8;
  if (headBytes.length < tableEnd) {
    throw new Error("无法解析 MOBI 文件：记录偏移表不完整");
  }

  const recordOffsets: number[] = [];
  for (let i = 0; i < numRecords; i++) {
    recordOffsets.push(headBytes.readUInt32BE(78 + i * 8));
  }

  return { dbName, magic, numRecords, recordOffsets };
}

function parseRecord0(r0: Buffer, dbName: string, magic: string): MobiRecord0Info {
  if (r0.length < PALM_DOC_HEADER_LEN) {
    throw new Error("无法解析 MOBI 文件：头记录不完整");
  }

  const compression = r0.readUInt16BE(0);
  const textLength = r0.readUInt32BE(4);
  const textRecordCount = r0.readUInt16BE(8);
  const encryptionType = r0.readUInt16BE(12);
  const mobiMagic =
    r0.length >= 20 ? r0.subarray(16, 20).toString("ascii") : "";

  if (magic === "TEXtREAd" || mobiMagic !== "MOBI") {
    return {
      compression,
      textLength,
      textRecordCount,
      encryptionType,
      mobiMagic,
      headerLength: 0,
      fileVersion: 0,
      fdstIndex: 0xffffffff,
      extraRecordDataFlags: 0,
      encoding: 65001,
      firstImageIndex: 0xffffffff,
      fullName: dbName,
      hasExth: false,
      exthMap: new Map(),
    };
  }

  const headerLength = r0.readUInt32BE(20);
  const fileVersion = r0.length >= 100 ? r0.readUInt32BE(96) : 0;
  const encoding = r0.length >= 32 ? r0.readUInt32BE(28) : 65001;
  const firstImageIndex =
    r0.length >= 112 ? r0.readUInt32BE(108) : 0xffffffff;
  const exthFlags = r0.length >= 132 ? r0.readUInt32BE(128) : 0;
  const hasExth = (exthFlags & 0x40) !== 0;
  const fdstIndex =
    headerLength >= 196 && r0.length >= 212
      ? r0.readUInt32BE(208)
      : 0xffffffff;
  const extraRecordDataFlags =
    headerLength >= 246 && r0.length >= 262 ? r0.readUInt16BE(258) : 0;

  let fullName = "";
  if (r0.length >= 92) {
    const fullNameOff = r0.readUInt32BE(84);
    const fullNameLen = r0.readUInt32BE(88);
    if (
      fullNameLen > 0 &&
      fullNameLen <= 2048 &&
      fullNameOff + fullNameLen <= r0.length
    ) {
      fullName = normalizeWhitespace(
        decodeBufferText(
          r0.subarray(fullNameOff, fullNameOff + fullNameLen),
          encoding
        ).replace(/\0/g, "")
      );
    }
  }
  if (!fullName) {
    fullName = dbName;
  }

  const exthMap = new Map<number, Buffer>();
  if (hasExth && headerLength >= 116) {
    const exthStart = PALM_DOC_HEADER_LEN + headerLength;
    if (
      exthStart + 12 <= r0.length &&
      r0.subarray(exthStart, exthStart + 4).toString("ascii") === "EXTH"
    ) {
      const count = r0.readUInt32BE(exthStart + 8);
      let pos = exthStart + 12;
      for (let i = 0; i < count && pos + 8 <= r0.length; i++) {
        const type = r0.readUInt32BE(pos);
        const len = r0.readUInt32BE(pos + 4);
        if (len < 8 || pos + len > r0.length) break;
        exthMap.set(type, r0.subarray(pos + 8, pos + len));
        pos += len;
      }
    }
  }

  return {
    compression,
    textLength,
    textRecordCount,
    encryptionType,
    mobiMagic,
    headerLength,
    fileVersion,
    fdstIndex,
    extraRecordDataFlags,
    encoding,
    firstImageIndex,
    fullName,
    hasExth,
    exthMap,
  };
}

function extractMetadataFromRecord0(
  r0Info: MobiRecord0Info,
  includeCover: (
    coverRecordIndex: number
  ) => { coverBuffer: Buffer; coverExt: string } | null
): { metadata: ParsedEbookMetadata; hasEmbeddedCover: boolean } {
  const metadata: ParsedEbookMetadata = {};

  const exthStr = (type: number): string | undefined => {
    const buf = r0Info.exthMap.get(type);
    if (!buf || buf.length === 0) return undefined;
    const s = normalizeWhitespace(
      decodeBufferText(buf, r0Info.encoding).replace(/\0/g, "")
    );
    return s || undefined;
  };

  const title = exthStr(503) || r0Info.fullName || undefined;
  if (title) metadata.title = title;

  const author = exthStr(100);
  if (author) metadata.author = author;

  const publisher = exthStr(101);
  if (publisher) metadata.publisher = publisher;

  const desc = exthStr(103);
  if (desc) metadata.summary = stripHtmlTags(desc);

  const isbn = exthStr(104);
  if (isbn) metadata.isbn = isbn;

  const pubDate = normalizeMobiDate(exthStr(106));
  if (pubDate) metadata.publishDate = pubDate;

  let hasEmbeddedCover = false;
  const coverBufEntry = r0Info.exthMap.get(201) ?? r0Info.exthMap.get(129);
  if (
    coverBufEntry &&
    coverBufEntry.length >= 4 &&
    r0Info.firstImageIndex !== 0xffffffff
  ) {
    const coverOffset = coverBufEntry.readUInt32BE(0);
    if (coverOffset < 10000) {
      const cover = includeCover(r0Info.firstImageIndex + coverOffset);
      if (cover) {
        metadata.coverBuffer = cover.coverBuffer;
        metadata.coverExt = cover.coverExt;
        hasEmbeddedCover = true;
      }
    }
  }

  return { metadata, hasEmbeddedCover };
}

function resolveRecordBounds(
  header: PalmHeaderInfo,
  recordIndex: number,
  totalFileSize: number
): { start: number; end: number } | null {
  if (recordIndex < 0 || recordIndex >= header.numRecords) return null;
  const start = header.recordOffsets[recordIndex];
  const end =
    recordIndex + 1 < header.numRecords
      ? header.recordOffsets[recordIndex + 1]
      : totalFileSize;
  if (start < 0 || end <= start || end > totalFileSize) return null;
  return { start, end };
}

/**
 * Fast file-path preview for MOBI: reads only PalmDB record table, Record 0, and optional cover record.
 */
export function inspectMobiFileFast(filePath: string): MobiMetadataPreview {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  if (fileSize < 86) {
    throw new Error("无法解析 MOBI 文件：文件过小或已损坏");
  }

  const fd = fs.openSync(filePath, "r");
  try {
    const initialHead = Buffer.alloc(Math.min(fileSize, 86));
    fs.readSync(fd, initialHead, 0, initialHead.length, 0);
    const numRecords = initialHead.readUInt16BE(76);
    const tableEnd = 78 + numRecords * 8;
    if (tableEnd > fileSize) {
      throw new Error("无法解析 MOBI 文件：记录表越界");
    }

    const headBuf =
      tableEnd <= initialHead.length
        ? initialHead
        : (() => {
            const full = Buffer.alloc(tableEnd);
            fs.readSync(fd, full, 0, tableEnd, 0);
            return full;
          })();

    const palm = parsePalmHeader(headBuf);
    const r0Bounds = resolveRecordBounds(palm, 0, fileSize);
    if (!r0Bounds || r0Bounds.end - r0Bounds.start < PALM_DOC_HEADER_LEN) {
      throw new Error("无法解析 MOBI 文件：头记录无效");
    }

    const r0 = Buffer.alloc(r0Bounds.end - r0Bounds.start);
    fs.readSync(fd, r0, 0, r0.length, r0Bounds.start);
    const r0Info = parseRecord0(r0, palm.dbName, palm.magic);

    const isDrmProtected = r0Info.encryptionType !== 0;
    if (isDrmProtected) {
      return {
        metadata: { title: r0Info.fullName || palm.dbName || undefined },
        hasEmbeddedCover: false,
        isDrmProtected: true,
      };
    }

    const { metadata, hasEmbeddedCover } = extractMetadataFromRecord0(
      r0Info,
      (coverIdx) => {
        const bounds = resolveRecordBounds(palm, coverIdx, fileSize);
        if (!bounds) return null;
        const len = bounds.end - bounds.start;
        if (len < 16 || len > MAX_FAST_COVER_BYTES) return null;
        const imgBuf = Buffer.alloc(len);
        fs.readSync(fd, imgBuf, 0, len, bounds.start);
        const detected = detectRasterMime(imgBuf);
        if (!detected) return null;
        return { coverBuffer: imgBuf, coverExt: detected.ext };
      }
    );

    return { metadata, hasEmbeddedCover, isDrmProtected: false };
  } finally {
    fs.closeSync(fd);
  }
}

export function parseMobiMetadataOnly(buffer: Buffer): MobiMetadataPreview {
  if (buffer.length < 86) {
    throw new Error("无法解析 MOBI 文件：文件过小或已损坏");
  }
  const numRecords = buffer.readUInt16BE(76);
  const tableEnd = 78 + numRecords * 8;
  if (tableEnd > buffer.length) {
    throw new Error("无法解析 MOBI 文件：记录表越界");
  }

  const palm = parsePalmHeader(buffer.subarray(0, tableEnd));
  const r0Bounds = resolveRecordBounds(palm, 0, buffer.length);
  if (!r0Bounds) {
    throw new Error("无法解析 MOBI 文件：头记录缺失");
  }
  const r0 = buffer.subarray(r0Bounds.start, r0Bounds.end);
  const r0Info = parseRecord0(r0, palm.dbName, palm.magic);

  if (r0Info.encryptionType !== 0) {
    return {
      metadata: { title: r0Info.fullName || palm.dbName || undefined },
      hasEmbeddedCover: false,
      isDrmProtected: true,
    };
  }

  const { metadata, hasEmbeddedCover } = extractMetadataFromRecord0(
    r0Info,
    (coverIdx) => {
      const bounds = resolveRecordBounds(palm, coverIdx, buffer.length);
      if (!bounds) return null;
      const imgBuf = buffer.subarray(bounds.start, bounds.end);
      if (imgBuf.length < 16 || imgBuf.length > MAX_FAST_COVER_BYTES) return null;
      const detected = detectRasterMime(imgBuf);
      if (!detected) return null;
      return { coverBuffer: imgBuf, coverExt: detected.ext };
    }
  );

  return { metadata, hasEmbeddedCover, isDrmProtected: false };
}

function decompressPalmDocRecord(src: Buffer): Buffer {
  const out: number[] = [];
  let i = 0;
  const n = src.length;

  while (i < n) {
    const b = src[i++];
    if (b === 0x00 || (b >= 0x09 && b <= 0x7f)) {
      out.push(b);
    } else if (b >= 0x01 && b <= 0x08) {
      // Copy next b bytes literally
      const count = Math.min(b, n - i);
      for (let k = 0; k < count; k++) {
        out.push(src[i++]);
      }
    } else if (b >= 0x80 && b <= 0xbf) {
      // 2-byte LZ77 back-reference
      if (i >= n) break;
      const next = src[i++];
      const pair = (b << 8) | next;
      const dist = (pair >> 3) & 0x07ff;
      const length = (pair & 0x07) + 3;
      if (dist === 0 || dist > out.length) continue;
      for (let k = 0; k < length; k++) {
        out.push(out[out.length - dist]);
      }
    } else if (b >= 0xc0) {
      out.push(0x20, b ^ 0x80);
    }
  }

  return Buffer.from(out);
}

function readKf8TrailingEntrySize(data: Buffer): number {
  let num = 0;
  const len = data.length;
  for (let i = 1; i <= 4 && i <= len; i++) {
    const v = data[len - i];
    if ((v & 0x80) !== 0) {
      num = 0;
    }
    num = (num << 7) | (v & 0x7f);
    if ((v & 0x80) === 0) {
      return num;
    }
  }
  return 0;
}

function stripKf8TrailingData(rawRec: Buffer, extraFlags: number): Buffer {
  if (extraFlags === 0 || rawRec.length <= 4) return rawRec;
  let trim = 0;
  let test = extraFlags >> 1;
  while (test > 0) {
    if ((test & 1) !== 0) {
      const remaining = rawRec.subarray(0, rawRec.length - trim);
      trim += readKf8TrailingEntrySize(remaining);
    }
    test >>= 1;
  }
  if ((extraFlags & 1) !== 0) {
    const idx = rawRec.length - trim - 1;
    if (idx >= 0) {
      trim += (rawRec[idx] & 0x03) + 1;
    }
  }
  if (trim <= 0 || trim >= rawRec.length) return rawRec;
  return rawRec.subarray(0, rawRec.length - trim);
}

function decodeKindleBase32(code: string): number | null {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  let value = 0;
  for (let i = 0; i < normalized.length; i++) {
    const c = normalized.charCodeAt(i);
    let digit = -1;
    if (c >= 48 && c <= 57) digit = c - 48; // '0'-'9' => 0..9
    else if (c >= 65 && c <= 86) digit = c - 55; // 'A'-'V' => 10..31
    if (digit < 0) return null;
    value = value * 32 + digit;
    if (value > 20000) return null;
  }
  return value;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|nbsp|amp|lt|gt|quot|apos|mdash|ndash|hellip|ldquo|rdquo|lsquo|rsquo|middot|copy);/gi,
    (full, code: string) => {
      const lower = code.toLowerCase();
      if (lower === "nbsp") return " ";
      if (lower === "amp") return "&";
      if (lower === "lt") return "<";
      if (lower === "gt") return ">";
      if (lower === "quot") return '"';
      if (lower === "apos") return "'";
      if (lower === "mdash") return "—";
      if (lower === "ndash") return "–";
      if (lower === "hellip") return "…";
      if (lower === "ldquo" || lower === "rdquo") return "“";
      if (lower === "lsquo" || lower === "rsquo") return "‘";
      if (lower === "middot") return "·";
      if (lower === "copy") return "©";
      if (lower.startsWith("#x")) {
        const cp = parseInt(lower.slice(2), 16);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
          ? String.fromCodePoint(cp)
          : full;
      }
      if (lower.startsWith("#")) {
        const cp = parseInt(lower.slice(1), 10);
        return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
          ? String.fromCodePoint(cp)
          : full;
      }
      return full;
    }
  );
}

function isSafeLink(href: string): boolean {
  const collapsed = decodeHtmlEntities(href)
    .replace(/[\u0000-\u001f\u007f\s]+/g, "")
    .toLowerCase();
  return (
    collapsed.startsWith("#") ||
    collapsed.startsWith("http://") ||
    collapsed.startsWith("https://") ||
    collapsed.startsWith("mailto:")
  );
}

function getLocalTagName(el: Element): string {
  const raw = el.localName || el.nodeName || "";
  const idx = raw.indexOf(":");
  return (idx >= 0 ? raw.slice(idx + 1) : raw).toLowerCase();
}

function sanitizeMobiNode(
  node: Node,
  resolveImage: (rawSrc: string | null, recIndex: string | null) => string | null
): string {
  if (node.nodeType === 3 || node.nodeType === 4) {
    return escapeHtml(node.nodeValue || "");
  }
  if (node.nodeType !== 1) return "";

  const el = node as Element;
  const tag = getLocalTagName(el);

  if (DROP_MOBI_TAGS.has(tag)) return "";
  if (tag === "pagebreak") return "";

  let inner = "";
  for (let i = 0; i < node.childNodes.length; i++) {
    inner += sanitizeMobiNode(node.childNodes[i], resolveImage);
  }

  if (!ALLOWED_MOBI_TAGS.has(tag)) {
    return inner;
  }

  if (VOID_TAGS.has(tag)) {
    if (tag === "img") {
      const src = resolveImage(
        el.getAttribute("src"),
        el.getAttribute("recindex")
      );
      if (!src) return "";
      const alt = el.getAttribute("alt") || "";
      return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" />`;
    }
    return `<${tag} />`;
  }

  let attrStr = "";
  if (tag === "a") {
    const href = el.getAttribute("href");
    if (href && isSafeLink(href)) {
      attrStr = ` href="${escapeHtml(href)}"`;
    }
  } else if (tag === "ol") {
    const start = el.getAttribute("start");
    if (start && /^\d+$/.test(start)) {
      attrStr = ` start="${start}"`;
    }
  }

  return `<${tag}${attrStr}>${inner}</${tag}>`;
}

function decodeHtmlEntitiesForXml(text: string): string {
  const NAMED_MAP: Record<string, string> = {
    nbsp: "&#160;",
    mdash: "&#8212;",
    ndash: "&#8211;",
    hellip: "&#8230;",
    ldquo: "&#8220;",
    rdquo: "&#8221;",
    lsquo: "&#8216;",
    rsquo: "&#8217;",
    bull: "&#8226;",
    middot: "&#183;",
    copy: "&#169;",
    trade: "&#8482;",
    reg: "&#174;",
    times: "&#215;",
    divide: "&#247;",
    minus: "&#8722;",
    laquo: "&#171;",
    raquo: "&#187;",
    sect: "&#167;",
    para: "&#182;",
    deg: "&#176;",
    plusmn: "&#177;",
  };
  return text
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
      const mapped = NAMED_MAP[name.toLowerCase()];
      return mapped ?? full;
    })
    // Escape bare ampersands not starting a valid XML entity so XML DOMParser stays tolerant
    .replace(
      /&(?!(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos);)/g,
      "&amp;"
    );
}

function findFirstHeadingText(node: Node): string | null {
  if (node.nodeType === 1) {
    const el = node as Element;
    const tag = getLocalTagName(el);
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      const text = normalizeWhitespace(el.textContent || "");
      if (text && text.length <= 120) return text;
    }
  }
  for (let i = 0; i < node.childNodes.length; i++) {
    const found = findFirstHeadingText(node.childNodes[i]);
    if (found) return found;
  }
  return null;
}

function sanitizeMobiChapterHtml(
  rawHtml: string,
  resolveImage: (rawSrc: string | null, recIndex: string | null) => string | null
): { html: string; plainText: string; firstHeading: string | null } {
  const cleanedRaw = rawHtml
    .replace(/^\uFEFF/, "")
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<\/?(?:html|head|body)\b[^>]*>/gi, "")
    .replace(/<mbp:pagebreak\b[^>]*\/?>/gi, "")
    .replace(/<\/?mbp:[^>]*>/gi, "");

  // Normalize unclosed HTML void tags & HTML entities for XML DOMParser compatibility
  const xmlReady = decodeHtmlEntitiesForXml(cleanedRaw).replace(
    /<(br|hr|img)([^>]*?)\s*\/?>/gi,
    (_m, tag: string, attrs: string) => {
      const normalizedAttrs = attrs.replace(/\/+$/, "");
      return `<${tag}${normalizedAttrs} />`;
    }
  );

  let doc: Document | null = null;
  try {
    const parser = new DOMParser({
      onError: () => {
        // tolerate real-world MOBI HTML quirks
      },
    });
    doc = parser.parseFromString(
      `<div id="mobi-root">${xmlReady}</div>`,
      "text/xml"
    );
  } catch {
    doc = null;
  }

  const root = doc?.getElementById("mobi-root") ?? null;
  if (!root || !doc) {
    // Safe plain-text fallback if HTML contains illegal XML nesting
    const stripped = stripHtmlTags(cleanedRaw);
    if (!stripped) return { html: "", plainText: "", firstHeading: null };
    return {
      html: `<p>${escapeHtml(stripped)}</p>`,
      plainText: stripped,
      firstHeading: null,
    };
  }

  const serializer = new XMLSerializer();
  let html = "";
  let plainText = "";
  for (let i = 0; i < root.childNodes.length; i++) {
    const serialized = sanitizeMobiNode(root.childNodes[i], resolveImage);
    html += serialized;
  }
  html = html.replace(/\s*\/>/g, ">");
  plainText = stripHtmlTags(root.textContent || "");

  let firstHeading = findFirstHeadingText(root);
  if (!firstHeading) {
    const headingMatch = /<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i.exec(html);
    if (headingMatch) {
      const candidate = stripHtmlTags(headingMatch[1]);
      if (candidate && candidate.length <= 120) {
        firstHeading = candidate;
      }
    }
  }

  void serializer;
  return { html, plainText, firstHeading };
}

function splitRawMobiHtml(rawHtml: string, isAzw3 = false): string[] {
  const cleaned = rawHtml.replace(/^\uFEFF/, "");

  // 1. Classic MOBI pagebreak tags
  const pagebreakParts = cleaned
    .split(/<mbp:pagebreak\b[^>]*\/?>/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  let rawSections =
    pagebreakParts.length > 1 ? pagebreakParts : [cleaned.trim()];

  // 2. AZW3/KF8 split markers (Calibre / KindleGen part comments)
  if (isAzw3 && rawSections.length === 1) {
    const markerParts = rawSections[0]
      .split(/(?=<!--\s*(?:split|chapter|part)\b[^>]*-->|<\/?div[^>]*class=["'][^"']*part\d+[^"']*["'][^>]*>)/i)
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (markerParts.length > 1) {
      rawSections = markerParts;
    }
  }

  const sections: string[] = [];
  const splitLargeByHeadings = (
    section: string,
    maxChunk: number,
    minHeadingSplitLen: number
  ) => {
    if (section.length <= minHeadingSplitLen) {
      sections.push(section);
      return;
    }
    const headingSplits = section.split(/(?=<h[12]\b[^>]*>)/i);
    if (headingSplits.length > 1) {
      let current = "";
      for (const piece of headingSplits) {
        if (current && current.length + piece.length > maxChunk) {
          sections.push(current);
          current = piece;
        } else {
          current += piece;
        }
      }
      if (current.trim()) sections.push(current);
      return;
    }

    // Fallback split by </p> or </div> when a single block exceeds 60KB without headings
    if (section.length <= maxChunk) {
      sections.push(section);
      return;
    }
    const paraParts = section.split(/(?<=<\/(?:p|div|section|article)>)/i);
    let buf = "";
    for (const part of paraParts) {
      if (buf && buf.length + part.length > maxChunk) {
        sections.push(buf);
        buf = part;
      } else {
        buf += part;
      }
    }
    if (buf.trim()) sections.push(buf);
  };

  for (const section of rawSections) {
    if (section.length === 0) continue;
    if (isAzw3) {
      const h12Matches = section.match(/<h[12]\b[^>]*>/gi);
      if ((h12Matches && h12Matches.length >= 2) || section.length > 60 * 1024) {
        splitLargeByHeadings(section, 60 * 1024, 18 * 1024);
      } else {
        sections.push(section);
      }
    } else if (section.length <= 60 * 1024) {
      sections.push(section);
    } else {
      splitLargeByHeadings(section, 60 * 1024, 60 * 1024);
    }
  }

  return sections.length > 0 ? sections : [cleaned];
}

export async function parseMobiBuffer(
  buffer: Buffer,
  fallbackTitle?: string,
  format: "MOBI" | "AZW3" = "MOBI"
): Promise<ParsedEbookContent> {
  const isAzw3 = format === "AZW3";
  const label = isAzw3 ? "AZW3" : "MOBI";
  const preview = parseMobiMetadataOnly(buffer);
  if (preview.isDrmProtected) {
    throw new Error(`该 ${label} 文件包含 DRM 加密，暂不支持解析与在线阅读`);
  }

  const numRecords = buffer.readUInt16BE(76);
  const tableEnd = 78 + numRecords * 8;
  const palm = parsePalmHeader(buffer.subarray(0, tableEnd));
  const r0Bounds = resolveRecordBounds(palm, 0, buffer.length);
  if (!r0Bounds) {
    throw new Error(`无法解析 ${label} 文件：头记录缺失`);
  }
  const r0Info = parseRecord0(
    buffer.subarray(r0Bounds.start, r0Bounds.end),
    palm.dbName,
    palm.magic
  );

  if (r0Info.compression !== 1 && r0Info.compression !== 2) {
    throw new Error(
      `暂不支持该 ${label} 文件的压缩算法（算法编号 ${r0Info.compression}），请转换为 EPUB 或 TXT 后导入`
    );
  }

  const isKf8Container = isAzw3 || r0Info.fileVersion === 8;
  const textChunks: Buffer[] = [];
  const maxTextRecord = Math.min(
    r0Info.textRecordCount,
    palm.numRecords - 1
  );

  for (let recIdx = 1; recIdx <= maxTextRecord; recIdx++) {
    const bounds = resolveRecordBounds(palm, recIdx, buffer.length);
    if (!bounds) break;
    let rawRec = buffer.subarray(bounds.start, bounds.end);
    if (rawRec.length === 0) continue;
    if (isKf8Container && r0Info.extraRecordDataFlags !== 0) {
      rawRec = stripKf8TrailingData(rawRec, r0Info.extraRecordDataFlags);
    }
    if (r0Info.compression === 2) {
      textChunks.push(decompressPalmDocRecord(rawRec));
    } else {
      textChunks.push(rawRec);
    }
  }

  const fullTextBuf = Buffer.concat(textChunks);

  // For KF8/AZW3 with FDST, Flow 0 end sits at offset 16 (header 0..11, flow0Start 12..15, flow0End 16..19)
  let targetTextLength = r0Info.textLength;
  if (
    isKf8Container &&
    r0Info.fdstIndex !== 0xffffffff &&
    r0Info.fdstIndex > maxTextRecord &&
    r0Info.fdstIndex < palm.numRecords
  ) {
    const fdstBounds = resolveRecordBounds(palm, r0Info.fdstIndex, buffer.length);
    if (fdstBounds && fdstBounds.end - fdstBounds.start >= 20) {
      const fdst = buffer.subarray(fdstBounds.start, fdstBounds.end);
      if (fdst.subarray(0, 4).toString("ascii") === "FDST") {
        const flow0End = fdst.readUInt32BE(16);
        if (flow0End > 0 && (targetTextLength === 0 || flow0End < targetTextLength)) {
          targetTextLength = flow0End;
        }
      }
    }
  }

  const trimmedTextBuf =
    targetTextLength > 0 && targetTextLength < fullTextBuf.length
      ? fullTextBuf.subarray(0, targetTextLength)
      : fullTextBuf;

  const rawHtml = decodeBufferText(trimmedTextBuf, r0Info.encoding);
  const rawSections = splitRawMobiHtml(rawHtml, isKf8Container);

  const imageCache = new Map<number, string | null>();
  const resolveImage = (
    rawSrc: string | null,
    recIndexAttr: string | null
  ): string | null => {
    if (r0Info.firstImageIndex === 0xffffffff) return null;

    let relIndex: number | null = null;
    if (recIndexAttr && /^\d+$/.test(recIndexAttr.trim())) {
      const parsed = Number(recIndexAttr.trim());
      if (parsed >= 1) relIndex = parsed - 1;
    }
    if (relIndex === null && rawSrc) {
      const trimmed = rawSrc.trim();
      const numMatch = /^(\d{1,5})(?:\.[a-z0-9]+)?$/i.exec(trimmed);
      if (numMatch) {
        relIndex = Number(numMatch[1]) - 1;
      } else {
        const kindleEmbedMatch = /^kindle:embed:([0-9A-Za-z]+)/i.exec(trimmed);
        if (kindleEmbedMatch) {
          const decodedIdx = decodeKindleBase32(kindleEmbedMatch[1]);
          if (decodedIdx !== null && decodedIdx >= 1) {
            relIndex = decodedIdx - 1;
          }
        }
      }
    }
    if (relIndex === null || relIndex < 0 || relIndex > 10000) return null;

    const recordIndex = r0Info.firstImageIndex + relIndex;
    if (imageCache.has(recordIndex)) {
      return imageCache.get(recordIndex) ?? null;
    }

    const bounds = resolveRecordBounds(palm, recordIndex, buffer.length);
    if (!bounds) {
      imageCache.set(recordIndex, null);
      return null;
    }
    const imgBuf = buffer.subarray(bounds.start, bounds.end);
    if (imgBuf.length === 0 || imgBuf.length > MAX_INLINE_IMAGE_BYTES) {
      imageCache.set(recordIndex, null);
      return null;
    }
    const detected = detectRasterMime(imgBuf);
    if (!detected) {
      imageCache.set(recordIndex, null);
      return null;
    }
    const dataUri = `data:${detected.mime};base64,${imgBuf.toString("base64")}`;
    imageCache.set(recordIndex, dataUri);
    return dataUri;
  };

  const chapters: EbookChapter[] = [];
  const toc: { id: string; title: string; index: number }[] = [];

  for (const rawSec of rawSections) {
    const sanitized = sanitizeMobiChapterHtml(rawSec, resolveImage);
    if (!sanitized.html.trim() && !sanitized.plainText.trim()) continue;

    const index = chapters.length;
    const id = `${isAzw3 ? "azw3" : "mobi"}-ch-${index}`;
    const chapterTitle =
      sanitized.firstHeading ||
      (index === 0 && preview.metadata.title ? "正文开篇" : `第 ${index + 1} 节`);

    chapters.push({
      index,
      id,
      title: chapterTitle,
      html: sanitized.html || `<p>${escapeHtml(sanitized.plainText)}</p>`,
      text: sanitized.plainText,
    });
    toc.push({ id, title: chapterTitle, index });
  }

  if (chapters.length === 0) {
    throw new Error(`无法解析 ${label} 文件：未提取到有效正文内容`);
  }

  const title =
    preview.metadata.title?.trim() || fallbackTitle?.trim() || `未命名 ${label}`;
  const author = preview.metadata.author?.trim() || "未知作者";

  return {
    format,
    title,
    author,
    chapters,
    toc,
    metadata: preview.metadata,
  };
}

export async function parseAzw3Buffer(
  buffer: Buffer,
  fallbackTitle?: string
): Promise<ParsedEbookContent> {
  return parseMobiBuffer(buffer, fallbackTitle, "AZW3");
}
