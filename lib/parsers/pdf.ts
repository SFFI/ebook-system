import zlib from "node:zlib";
import { PDFDocument } from "pdf-lib";
import type { ParsedEbookContent, ParsedEbookMetadata } from "../types";

function cleanPdfText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/\u0000/g, "").trim();
  return cleaned || undefined;
}

function formatPdfDate(rawDate: string | undefined): string | undefined {
  if (!rawDate) return undefined;
  const trimmed = rawDate.trim();
  // ISO YYYY-MM-DD form
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (year >= 1400 && year <= 2200 && month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const d = new Date(Date.UTC(year, month - 1, day));
      if (
        !Number.isNaN(d.getTime()) &&
        d.getUTCFullYear() === year &&
        d.getUTCMonth() === month - 1 &&
        d.getUTCDate() === day
      ) {
        return d.toISOString().slice(0, 10);
      }
    }
    return undefined;
  }

  // Standard PDF date: D:YYYYMMDDHHmmSSOHH'mm'
  const match =
    /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/.exec(trimmed);
  if (!match) return undefined;

  const year = Number(match[1]);
  const month = match[2] ? Number(match[2]) : 1;
  const day = match[3] ? Number(match[3]) : 1;
  const hour = match[4] ? Number(match[4]) : 0;
  const minute = match[5] ? Number(match[5]) : 0;
  const second = match[6] ? Number(match[6]) : 0;

  if (
    year < 1400 ||
    year > 2200 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return undefined;
  }

  const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  ) {
    return undefined;
  }
  return d.toISOString().slice(0, 10);
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (!clean || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return "";
  }
  const buf = Buffer.from(clean, "hex");
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // UTF-16BE
    let out = "";
    for (let i = 2; i + 1 < buf.length; i += 2) {
      const code = (buf[i] << 8) | buf[i + 1];
      if (code >= 0x20) out += String.fromCharCode(code);
    }
    return out.trim();
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString("utf8").trim();
  }
  // Check if plain ASCII/UTF-8
  const utf8 = buf.toString("utf8");
  // Reject obviously garbled binary strings (high ratio of control/replacement chars)
  const printable = utf8.replace(/[\x20-\x7e\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/g, "");
  if (utf8.length > 0 && printable.length / utf8.length > 0.4) {
    return "";
  }
  return utf8.trim();
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[++i];
      if (next === "n") out += "\n";
      else if (next === "r") out += "\r";
      else if (next === "t") out += "\t";
      else if (next === "b") out += "\b";
      else if (next === "f") out += "\f";
      else if (next === "(" || next === ")" || next === "\\") out += next;
      else if (/[0-7]/.test(next)) {
        let oct = next;
        if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
        if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else if (next === "\r" || next === "\n") {
        // Line continuation
      }
    } else {
      out += ch;
    }
  }
  // Check UTF-16BE BOM inside literal string
  if (out.length >= 2 && out.charCodeAt(0) === 0xfe && out.charCodeAt(1) === 0xff) {
    let decoded = "";
    for (let i = 2; i + 1 < out.length; i += 2) {
      const code = (out.charCodeAt(i) << 8) | out.charCodeAt(i + 1);
      if (code >= 0x20) decoded += String.fromCharCode(code);
    }
    return decoded.trim();
  }
  // Filter out garbled binary blobs
  const nonControl = out.replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, "");
  return nonControl.trim();
}

function extractPdfInfoString(source: string, key: string): string | undefined {
  const escapedKey = key.replace("/", "\\/");
  // Hex string form: /Title <FEFF...>
  const hexRe = new RegExp(`${escapedKey}\\s*<([0-9a-fA-F\\s]+)>`);
  const hexMatch = hexRe.exec(source);
  if (hexMatch) {
    const val = cleanPdfText(decodePdfHexString(hexMatch[1]));
    if (val) return val;
  }

  // Literal string form: /Title (...)
  const keyIdx = source.indexOf(key);
  if (keyIdx !== -1) {
    const after = source.slice(keyIdx + key.length, keyIdx + key.length + 512).trimStart();
    if (after.startsWith("(")) {
      let depth = 1;
      let escaped = false;
      let end = -1;
      for (let i = 1; i < after.length; i++) {
        const c = after[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (c === "\\") {
          escaped = true;
          continue;
        }
        if (c === "(") depth++;
        else if (c === ")") {
          depth--;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end > 1) {
        const val = cleanPdfText(decodePdfLiteralString(after.slice(1, end)));
        if (val) return val;
      }
    }
  }

  return undefined;
}

function extractMaxPageCountFromText(source: string): number {
  let maxCount = 0;
  // Match /Type /Pages ... /Count N OR /Count N ... /Type /Pages
  const re1 = /\/Type\s*\/Pages\b[^>]{0,120}?\/Count\s+(\d+)/g;
  const re2 = /\/Count\s+(\d+)[^>]{0,120}?\/Type\s*\/Pages\b/g;
  for (const re of [re1, re2]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > maxCount && n < 100000) {
        maxCount = n;
      }
    }
  }
  return maxCount;
}

interface CompressedObjStmData {
  totalPages: number;
  title?: string;
  author?: string;
  summary?: string;
  publishDate?: string;
}

function tryExtractFromCompressedObjStm(buffer: Buffer): CompressedObjStmData {
  const result: CompressedObjStmData = { totalPages: 0 };
  const textChunks: string[] = [];
  let offset = 0;
  const maxStreamsToInspect = 40;
  let inspected = 0;

  while (offset < buffer.length && inspected < maxStreamsToInspect) {
    const idx = buffer.indexOf("/ObjStm", offset, "latin1");
    if (idx === -1) break;
    offset = idx + 7;

    const streamKw = buffer.indexOf("stream", idx, "latin1");
    if (streamKw === -1 || streamKw - idx > 300) continue;
    let dataStart = streamKw + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a) dataStart += 1;
    else continue;

    const endKw = buffer.indexOf("endstream", dataStart, "latin1");
    if (endKw === -1) break;
    const streamBytes = buffer.subarray(dataStart, endKw);
    inspected++;

    if (streamBytes.length === 0 || streamBytes.length > 4 * 1024 * 1024) {
      continue;
    }
    try {
      const inflated = zlib
        .inflateSync(streamBytes, { maxOutputLength: 8 * 1024 * 1024 })
        .toString("latin1");
      textChunks.push(inflated);
      const c = extractMaxPageCountFromText(inflated);
      if (c > result.totalPages) result.totalPages = c;
    } catch {
      // Not zlib, exceeds cap, or malformed stream; ignore safely
    }
  }

  if (textChunks.length > 0) {
    const joined = textChunks.join("\n");
    result.title = extractPdfInfoString(joined, "/Title");
    result.author = extractPdfInfoString(joined, "/Author");
    result.summary = extractPdfInfoString(joined, "/Subject");
    const rawDate =
      extractPdfInfoString(joined, "/CreationDate") ??
      extractPdfInfoString(joined, "/ModDate");
    result.publishDate = formatPdfDate(rawDate);
  }

  return result;
}

export interface FastPdfInspection {
  validPdf: boolean;
  totalPages: number;
  title?: string;
  author?: string;
  summary?: string;
  publishDate?: string;
}

export function inspectPdfBufferFast(buffer: Buffer): FastPdfInspection {
  // Spec allows %PDF-M.N within the first 1024 bytes
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 1024)).toString("latin1");
  if (!/%PDF-\d\.\d/.test(headerSlice)) {
    return { validPdf: false, totalPages: 0 };
  }

  // Sample head (64KB) and tail (256KB) where Catalog/Pages/Info dictionaries reside
  const headLen = Math.min(buffer.length, 64 * 1024);
  const tailStart = Math.max(0, buffer.length - 256 * 1024);
  const head = buffer.subarray(0, headLen).toString("latin1");
  const tail = buffer.subarray(tailStart).toString("latin1");
  const combined = tailStart <= headLen ? head : `${head}\n${tail}`;

  const hasPdfStructure =
    /(?:\bobj\b|\bendobj\b|\bstartxref\b|%%EOF\b|\/Root\b|\/Type\s*\/Pages\b)/.test(
      combined
    );
  if (!hasPdfStructure) {
    return { validPdf: false, totalPages: 0 };
  }

  let title = extractPdfInfoString(combined, "/Title");
  let author = extractPdfInfoString(combined, "/Author");
  let summary = extractPdfInfoString(combined, "/Subject");
  const rawDate =
    extractPdfInfoString(combined, "/CreationDate") ??
    extractPdfInfoString(combined, "/ModDate");
  let publishDate = formatPdfDate(rawDate);

  let totalPages = extractMaxPageCountFromText(combined);
  if (
    (totalPages === 0 || (!title && !author)) &&
    buffer.length <= 8 * 1024 * 1024
  ) {
    const objStm = tryExtractFromCompressedObjStm(buffer);
    if (objStm.totalPages > totalPages) totalPages = objStm.totalPages;
    if (!title && objStm.title) title = objStm.title;
    if (!author && objStm.author) author = objStm.author;
    if (!summary && objStm.summary) summary = objStm.summary;
    if (!publishDate && objStm.publishDate) publishDate = objStm.publishDate;
  }

  return {
    validPdf: true,
    totalPages,
    title,
    author,
    summary,
    publishDate,
  };
}

export async function parsePdfBuffer(
  buffer: Buffer,
  fallbackTitle?: string,
  options?: { skipHeavyFallback?: boolean }
): Promise<ParsedEbookContent> {
  const fast = inspectPdfBufferFast(buffer);
  if (!fast.validPdf) {
    throw new Error("无法解析 PDF 文件：文件已损坏或非有效 PDF 格式");
  }

  let totalPages = fast.totalPages;
  let pdfTitle = fast.title;
  let pdfAuthor = fast.author;
  let pdfSubject = fast.summary;
  let publishDate = fast.publishDate;

  // Only fall back to full pdf-lib AST load for small PDFs where metadata or /Count wasn't found
  if (
    !options?.skipHeavyFallback &&
    (totalPages <= 0 || !pdfTitle) &&
    buffer.length <= 4 * 1024 * 1024
  ) {
    try {
      const pdfDoc = await PDFDocument.load(buffer, {
        ignoreEncryption: true,
        throwOnInvalidObject: false,
        updateMetadata: false,
      });
      totalPages = pdfDoc.getPageCount();
      if (!pdfTitle) {
        try {
          pdfTitle = cleanPdfText(pdfDoc.getTitle());
        } catch {
          // ignore malformed title
        }
      }
      if (!pdfAuthor) {
        try {
          pdfAuthor = cleanPdfText(pdfDoc.getAuthor());
        } catch {
          // ignore malformed author
        }
      }
      if (!pdfSubject) {
        try {
          pdfSubject = cleanPdfText(pdfDoc.getSubject());
        } catch {
          // ignore malformed subject
        }
      }
      if (!publishDate) {
        for (const getter of [
          () => pdfDoc.getCreationDate(),
          () => pdfDoc.getModificationDate(),
        ]) {
          try {
            const candidate = formatPdfDate(getter()?.toISOString());
            if (candidate) {
              publishDate = candidate;
              break;
            }
          } catch {
            // ignore malformed date
          }
        }
      }
    } catch {
      // Keep fast-inspection fallback if pdf-lib rejects a quirky real-world PDF
    }
  }

  const metadata: ParsedEbookMetadata = {};
  if (pdfTitle) metadata.title = pdfTitle;
  if (pdfAuthor) metadata.author = pdfAuthor;
  if (pdfSubject) metadata.summary = pdfSubject;
  if (publishDate) metadata.publishDate = publishDate;

  const title = pdfTitle || fallbackTitle?.trim() || "未命名 PDF";

  return {
    format: "PDF",
    title,
    author: pdfAuthor || "未知作者",
    chapters: [],
    toc: [],
    totalPages: totalPages > 0 ? totalPages : 1,
    metadata,
  };
}
