import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { createCategory } from "./categories";
import {
  createBookRecord,
  parseTagsInput,
} from "./books";
import { getDb } from "./db";
import { parseEbookBuffer, parseTxtMetadataOnly } from "./parsers";
import { parseEpubMetadataOnly } from "./parsers/epub";
import { inspectMobiFileFast, parseMobiMetadataOnly } from "./parsers/mobi";
import { inspectPdfBufferFast } from "./parsers/pdf";
import {
  deleteBookFile,
  deleteCoverFile,
  inferFormatFromFilename,
  inferFormatFromMime,
  saveBookBuffer,
  saveCoverBuffer,
  validateRasterCoverFile,
} from "./storage";
import type {
  BookFormat,
  BookItem,
  BookVisibility,
  UserRecord,
} from "./types";
import { BOOK_FORMATS, BOOK_VISIBILITIES } from "./types";

const MAX_SCAN_DEPTH = 5;
const MAX_SCAN_FILES = 500;
const HIDDEN_AND_SYSTEM_DIRS = new Set([
  "node_modules",
  "$recycle.bin",
  "system volume information",
  "__pycache__",
]);

const SIBLING_COVER_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"];
const GENERIC_COVER_NAMES = ["cover", "封面", "front", "folder"];

export interface ScannedBookCandidate {
  filePath: string;
  fileName: string;
  relativePath: string;
  subDir: string | null;
  format: BookFormat;
  fileSize: number;
  fileFingerprint: string;
  title: string;
  author: string;
  publisher: string | null;
  publishDate: string | null;
  isbn: string | null;
  hasEmbeddedCover: boolean;
  siblingCoverPath: string | null;
  alreadyImported: boolean;
  existingBookId: number | null;
  parseError: string | null;
}

export interface DirectoryScanResult {
  dirPath: string;
  recursive: boolean;
  totalFound: number;
  newCount: number;
  duplicateCount: number;
  invalidCount: number;
  items: ScannedBookCandidate[];
}

export interface ImportItemResult {
  source: string;
  title: string;
  status: "imported" | "skipped" | "failed";
  bookId?: number;
  reason?: string;
}

export interface BatchImportSummary {
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  importedBooks: BookItem[];
  results: ImportItemResult[];
}

const FINGERPRINT_SLICE_BYTES = 64 * 1024;

export function computeBufferHash(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function computeFileHash(filePath: string): string | null {
  if (!fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) return null;
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const chunk = Buffer.allocUnsafe(64 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      hash.update(chunk.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

export function computeBufferFingerprint(buffer: Buffer): string {
  const hash = crypto.createHash("sha256");
  hash.update(`${buffer.length}:`);
  hash.update(buffer.subarray(0, Math.min(buffer.length, FINGERPRINT_SLICE_BYTES)));
  if (buffer.length > FINGERPRINT_SLICE_BYTES) {
    const tailStart = Math.max(
      FINGERPRINT_SLICE_BYTES,
      buffer.length - FINGERPRINT_SLICE_BYTES
    );
    hash.update(buffer.subarray(tailStart));
  }
  return hash.digest("hex");
}

export function computeFileFingerprint(filePath: string): {
  fingerprint: string;
  fileSize: number;
} {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const hash = crypto.createHash("sha256");
  hash.update(`${fileSize}:`);

  const fd = fs.openSync(filePath, "r");
  try {
    const headLen = Math.min(fileSize, FINGERPRINT_SLICE_BYTES);
    const head = Buffer.allocUnsafe(headLen);
    fs.readSync(fd, head, 0, headLen, 0);
    hash.update(head);

    if (fileSize > FINGERPRINT_SLICE_BYTES) {
      const tailStart = Math.max(
        FINGERPRINT_SLICE_BYTES,
        fileSize - FINGERPRINT_SLICE_BYTES
      );
      const tailLen = fileSize - tailStart;
      const tail = Buffer.allocUnsafe(tailLen);
      fs.readSync(fd, tail, 0, tailLen, tailStart);
      hash.update(tail);
    }
  } finally {
    fs.closeSync(fd);
  }

  return { fingerprint: hash.digest("hex"), fileSize };
}

function readFileSlice(filePath: string, start: number, length: number): Buffer {
  const fd = fs.openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(length);
    const read = fs.readSync(fd, buf, 0, length, start);
    return buf.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

export function findExistingBookByFingerprint(
  fingerprint: string,
  db?: DatabaseSync
): { id: number; title: string } | null {
  const conn = db ?? getDb();
  const row = conn
    .prepare(
      "SELECT id, title FROM books WHERE file_fingerprint = ? OR file_hash = ? LIMIT 1"
    )
    .get(fingerprint, fingerprint) as { id: number; title: string } | undefined;
  return row ?? null;
}

export function findExistingBookByHash(
  fileHash: string,
  db?: DatabaseSync
): { id: number; title: string } | null {
  const conn = db ?? getDb();
  const row = conn
    .prepare("SELECT id, title FROM books WHERE file_hash = ? LIMIT 1")
    .get(fileHash) as { id: number; title: string } | undefined;
  return row ?? null;
}

function findSiblingCover(
  filePath: string,
  siblingFiles: string[]
): string | null {
  const dir = path.dirname(filePath);
  const stem = path.basename(filePath, path.extname(filePath)).toLowerCase();
  const lowerMap = new Map<string, string>();
  for (const f of siblingFiles) {
    lowerMap.set(f.toLowerCase(), f);
  }

  // 1. Exact match with book filename stem (e.g. The Little Prince.jpg)
  for (const ext of SIBLING_COVER_EXTENSIONS) {
    const candidate = lowerMap.get(`${stem}.${ext}`);
    if (candidate) {
      return path.join(dir, candidate);
    }
  }

  // 2. Generic folder cover (cover.jpg / 封面.png / ...)
  for (const name of GENERIC_COVER_NAMES) {
    for (const ext of SIBLING_COVER_EXTENSIONS) {
      const candidate = lowerMap.get(`${name}.${ext}`);
      if (candidate) {
        return path.join(dir, candidate);
      }
    }
  }

  return null;
}

function getOrCreateSubDirCategory(
  subDir: string,
  cache: Map<string, number>,
  db: DatabaseSync
): number {
  const key = subDir.trim().toLowerCase();
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const existing = db
    .prepare("SELECT id FROM categories WHERE LOWER(name) = LOWER(?) LIMIT 1")
    .get(subDir.trim()) as { id: number } | undefined;
  if (existing) {
    cache.set(key, existing.id);
    return existing.id;
  }

  const created = createCategory({ name: subDir.trim() }, db);
  cache.set(key, created.id);
  return created.id;
}

interface DiscoveredLocalFile {
  fullPath: string;
  relativePath: string;
  subDir: string | null;
  format: BookFormat;
  siblingCoverPath: string | null;
}

function collectLocalEbookFiles(
  rootDir: string,
  recursive: boolean
): DiscoveredLocalFile[] {
  const results: DiscoveredLocalFile[] = [];

  function walk(currentDir: string, depth: number): void {
    if (results.length >= MAX_SCAN_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    const siblingFileNames = entries
      .filter((e) => e.isFile() && !e.isSymbolicLink() && !e.name.startsWith("."))
      .map((e) => e.name);

    // Process files first for deterministic ordering
    entries.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));

    for (const entry of entries) {
      if (results.length >= MAX_SCAN_FILES) return;
      if (entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".")) continue;

      const fullPath = path.join(currentDir, entry.name);
      if (entry.isFile()) {
        const format = inferFormatFromFilename(entry.name);
        if (!format) continue;

        const rel = path.relative(rootDir, fullPath).replace(/\\/g, "/");
        const relDir = path.dirname(rel);
        const subDir =
          relDir && relDir !== "." && relDir !== ""
            ? relDir.split("/")[0]
            : null;

        results.push({
          fullPath,
          relativePath: rel,
          subDir,
          format,
          siblingCoverPath: findSiblingCover(fullPath, siblingFileNames),
        });
      }
    }

    if (!recursive || depth >= MAX_SCAN_DEPTH) return;

    for (const entry of entries) {
      if (results.length >= MAX_SCAN_FILES) return;
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
      if (entry.name.startsWith(".")) continue;
      if (HIDDEN_AND_SYSTEM_DIRS.has(entry.name.toLowerCase())) continue;

      walk(path.join(currentDir, entry.name), depth + 1);
    }
  }

  walk(rootDir, 0);
  return results;
}

export async function scanLocalDirectory(
  rawDirPath: string,
  options: { recursive?: boolean } = {},
  db?: DatabaseSync
): Promise<DirectoryScanResult> {
  const conn = db ?? getDb();
  const trimmed = rawDirPath.trim();
  if (!trimmed) {
    throw new Error("请输入要扫描的目录路径");
  }

  const resolvedDir = path.resolve(trimmed);
  if (!fs.existsSync(resolvedDir)) {
    throw new Error(`目录不存在：${resolvedDir}`);
  }

  const stat = fs.statSync(resolvedDir);
  if (!stat.isDirectory()) {
    throw new Error(`指定路径不是有效目录：${resolvedDir}`);
  }

  const recursive = options.recursive !== false;
  const discovered = collectLocalEbookFiles(resolvedDir, recursive);
  const items: ScannedBookCandidate[] = [];

  let idx = 0;
  for (const entry of discovered) {
    idx++;
    if (idx % 10 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    let fileSize = 0;
    let fileFingerprint = "";
    try {
      const fp = computeFileFingerprint(entry.fullPath);
      fileSize = fp.fileSize;
      fileFingerprint = fp.fingerprint;
    } catch {
      continue;
    }

    const existing = findExistingBookByFingerprint(fileFingerprint, conn);
    const fallbackName = path.basename(entry.fullPath, path.extname(entry.fullPath));

    let title = fallbackName;
    let author = "未知作者";
    let publisher: string | null = null;
    let publishDate: string | null = null;
    let isbn: string | null = null;
    let hasEmbeddedCover = false;
    let parseError: string | null = null;

    try {
      if (entry.format === "PDF") {
        // Fast tail+head inspection for large PDFs without loading 70MB+ files into RAM
        const header = readFileSlice(entry.fullPath, 0, Math.min(fileSize, 64 * 1024));
        if (header.indexOf("%PDF-", 0, "latin1") === -1) {
          throw new Error("无法解析 PDF 文件：文件已损坏或非有效 PDF 格式");
        }
        if (fileSize <= 512 * 1024) {
          const fullBuf = fs.readFileSync(entry.fullPath);
          const fast = inspectPdfBufferFast(fullBuf);
          if (!fast.validPdf) {
            throw new Error("无法解析 PDF 文件：文件已损坏或非有效 PDF 格式");
          }
          title = fast.title || fallbackName;
          author = fast.author || "未知作者";
          publisher = null;
          publishDate = fast.publishDate ?? null;
          isbn = null;
        } else {
          const tailStart = Math.max(0, fileSize - 256 * 1024);
          const tail = readFileSlice(entry.fullPath, tailStart, fileSize - tailStart);
          const combined = Buffer.concat([header, Buffer.from("\n"), tail]);
          const fast = inspectPdfBufferFast(combined);
          if (!fast.validPdf) {
            throw new Error("无法解析 PDF 文件：文件已损坏或非有效 PDF 格式");
          }
          title = fast.title || fallbackName;
          author = fast.author || "未知作者";
          publishDate = fast.publishDate ?? null;
        }
      } else if (entry.format === "TXT" || entry.format === "MD") {
        const previewLen = Math.min(fileSize, 32 * 1024);
        const previewBuf = readFileSlice(entry.fullPath, 0, previewLen);
        const text = previewBuf
          .toString("utf8")
          .replace(/^\uFEFF/, "")
          .replace(/\r\n/g, "\n");
        if (entry.format === "MD") {
          const h1 = /^#\s+(.+?)\s*#*$/m.exec(text);
          title = h1?.[1]?.replace(/[*_~`]/g, "").trim() || fallbackName;
        }
      } else if (entry.format === "MOBI" || entry.format === "AZW3") {
        if (fileSize > 512 * 1024 * 1024) {
          throw new Error(`${entry.format} 文件过大（超过 512MB）`);
        }
        const preview = inspectMobiFileFast(entry.fullPath);
        const meta = preview.metadata;
        title = meta.title?.trim() || fallbackName;
        if (meta.author && meta.author !== "未知作者") {
          author = meta.author;
        }
        publisher = meta.publisher?.trim() || null;
        publishDate = meta.publishDate?.trim() || null;
        isbn = meta.isbn?.trim() || null;
        hasEmbeddedCover = preview.hasEmbeddedCover;
        if (preview.isDrmProtected) {
          parseError = `该 ${entry.format} 文件包含 DRM 加密，暂不支持解析`;
        }
      } else if (fileSize <= 60 * 1024 * 1024) {
        // EPUB metadata-only OPF preview (no spine decompression or cover base64 decoding)
        const buffer = fs.readFileSync(entry.fullPath);
        const preview = await parseEpubMetadataOnly(buffer);
        const meta = preview.metadata;
        title = meta.title?.trim() || fallbackName;
        if (meta.author && meta.author !== "未知作者") {
          author = meta.author;
        }
        publisher = meta.publisher?.trim() || null;
        publishDate = meta.publishDate?.trim() || null;
        isbn = meta.isbn?.trim() || null;
        hasEmbeddedCover = preview.hasEmbeddedCover;
      } else {
        title = fallbackName;
      }
    } catch (err) {
      parseError = err instanceof Error ? err.message : "文件解析失败";
    }

    items.push({
      filePath: entry.fullPath,
      fileName: path.basename(entry.fullPath),
      relativePath: entry.relativePath,
      subDir: entry.subDir,
      format: entry.format,
      fileSize,
      fileFingerprint,
      title,
      author,
      publisher,
      publishDate,
      isbn,
      hasEmbeddedCover,
      siblingCoverPath: entry.siblingCoverPath,
      alreadyImported: Boolean(existing),
      existingBookId: existing?.id ?? null,
      parseError,
    });
  }

  return {
    dirPath: resolvedDir,
    recursive,
    totalFound: items.length,
    newCount: items.filter((i) => !i.alreadyImported && !i.parseError).length,
    duplicateCount: items.filter((i) => i.alreadyImported).length,
    invalidCount: items.filter((i) => Boolean(i.parseError)).length,
    items,
  };
}

export interface LocalImportEntryInput {
  filePath: string;
  siblingCoverPath?: string | null;
  subDir?: string | null;
  title?: string;
  author?: string;
  tags?: string[];
}

export interface BatchImportCommonOptions {
  categoryId?: number | null;
  seriesId?: number | null;
  visibility?: BookVisibility;
  allowedUserIds?: number[];
  tags?: string[];
  autoCategoryFromSubDir?: boolean;
  skipDuplicates?: boolean;
}

export async function importScannedLocalBooks(
  entries: LocalImportEntryInput[],
  options: BatchImportCommonOptions,
  adminUser: UserRecord,
  db?: DatabaseSync
): Promise<BatchImportSummary> {
  const conn = db ?? getDb();
  const visibility: BookVisibility =
    options.visibility && BOOK_VISIBILITIES.includes(options.visibility)
      ? options.visibility
      : "PUBLIC";
  const commonTags = parseTagsInput(options.tags);
  const allowedUserIds =
    visibility === "RESTRICTED" ? options.allowedUserIds ?? [] : [];
  const skipDuplicates = options.skipDuplicates !== false;

  const seenHashes = new Set<string>();
  const categoryCache = new Map<string, number>();
  const importedBooks: BookItem[] = [];
  const results: ImportItemResult[] = [];

  let importedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const entry of entries) {
    const rawPath = entry.filePath?.trim();
    if (!rawPath) {
      failedCount++;
      results.push({
        source: "",
        title: entry.title || "未知文件",
        status: "failed",
        reason: "文件路径为空",
      });
      continue;
    }

    const resolvedFile = path.resolve(rawPath);
    const fileName = path.basename(resolvedFile);
    const inferredFormat = inferFormatFromFilename(fileName);
    if (!inferredFormat) {
      failedCount++;
      results.push({
        source: resolvedFile,
        title: entry.title || fileName,
        status: "failed",
        reason: "不支持的电子书格式",
      });
      continue;
    }

    if (!fs.existsSync(resolvedFile) || !fs.statSync(resolvedFile).isFile()) {
      failedCount++;
      results.push({
        source: resolvedFile,
        title: entry.title || fileName,
        status: "failed",
        reason: "源文件不存在",
      });
      continue;
    }

    let savedBookPath: string | null = null;
    let savedCoverPath: string | null = null;

    try {
      const fp = computeFileFingerprint(resolvedFile);
      const fileFingerprint = fp.fingerprint;
      const fallbackName = path.basename(fileName, path.extname(fileName));

      if (skipDuplicates) {
        if (seenHashes.has(fileFingerprint)) {
          skippedCount++;
          results.push({
            source: resolvedFile,
            title: entry.title || fallbackName,
            status: "skipped",
            reason: "与本批次前序文件重复",
          });
          continue;
        }
        const existing = findExistingBookByFingerprint(fileFingerprint, conn);
        if (existing) {
          seenHashes.add(fileFingerprint);
          skippedCount++;
          results.push({
            source: resolvedFile,
            title: existing.title,
            status: "skipped",
            bookId: existing.id,
            reason: "书库中已存在相同文件",
          });
          continue;
        }
      }

      const buffer = fs.readFileSync(resolvedFile);
      const parsed =
        inferredFormat === "TXT"
          ? {
              title: fallbackName,
              author: "未知作者",
              metadata: parseTxtMetadataOnly(buffer, fallbackName),
            }
          : inferredFormat === "PDF"
            ? await (await import("./parsers/pdf")).parsePdfBuffer(
                buffer,
                fallbackName,
                { skipHeavyFallback: true }
              )
            : await parseEbookBuffer(inferredFormat, buffer, fallbackName);
      const meta = parsed.metadata ?? {};
      const title =
        entry.title?.trim() || meta.title?.trim() || parsed.title || fallbackName;
      const author =
        entry.author?.trim() ||
        (parsed.author !== "未知作者" ? parsed.author : meta.author?.trim()) ||
        "未知作者";

      // Resolve cover: sibling cover image (same directory, non-symlink, <=10MB) > EPUB embedded cover > generated fallback
      let coverSource: "UPLOAD" | "EPUB" | "GENERATED" = "GENERATED";
      if (entry.siblingCoverPath) {
        const resolvedCover = path.resolve(entry.siblingCoverPath);
        const bookDir = path.dirname(resolvedFile);
        const coverDir = path.dirname(resolvedCover);
        if (
          coverDir === bookDir &&
          fs.existsSync(resolvedCover) &&
          !fs.lstatSync(resolvedCover).isSymbolicLink() &&
          fs.statSync(resolvedCover).isFile() &&
          fs.statSync(resolvedCover).size <= 10 * 1024 * 1024
        ) {
          const coverCheck = validateRasterCoverFile(path.basename(resolvedCover));
          if (coverCheck.valid) {
            savedCoverPath = saveCoverBuffer(
              fs.readFileSync(resolvedCover),
              coverCheck.ext
            );
            coverSource = "UPLOAD";
          }
        }
      }

      if (
        !savedCoverPath &&
        meta.coverBuffer &&
        meta.coverBuffer.length > 0
      ) {
        const rawExt = meta.coverExt || "png";
        const coverCheck = validateRasterCoverFile(`cover.${rawExt}`);
        savedCoverPath = saveCoverBuffer(
          meta.coverBuffer,
          coverCheck.valid ? rawExt : "png"
        );
        coverSource = "EPUB";
      }

      // Resolve category: explicit autoCategoryFromSubDir > default categoryId
      let resolvedCategoryId = options.categoryId ?? null;
      if (options.autoCategoryFromSubDir && entry.subDir?.trim()) {
        resolvedCategoryId = getOrCreateSubDirCategory(
          entry.subDir.trim(),
          categoryCache,
          conn
        );
      }

      const itemTags = Array.from(
        new Set([...commonTags, ...parseTagsInput(entry.tags)])
      );

      const ext =
        path.extname(fileName).replace(".", "").toLowerCase() ||
        inferredFormat.toLowerCase();
      const savedFile = saveBookBuffer(buffer, ext);
      savedBookPath = savedFile.relativePath;

      const book = createBookRecord(
        {
          title,
          author,
          publisher: meta.publisher ?? null,
          publishDate: meta.publishDate ?? null,
          isbn: meta.isbn ?? null,
          summary: meta.summary ?? null,
          format: inferredFormat,
          readStatus: "UNREAD",
          tags: itemTags,
          categoryId: resolvedCategoryId,
          seriesId: options.seriesId ?? null,
          filePath: savedFile.relativePath,
          fileSize: savedFile.fileSize,
          fileFingerprint,
          coverPath: savedCoverPath,
          coverSource,
          visibility,
          allowedUserIds,
          uploadedBy: adminUser.id,
        },
        conn
      );

      seenHashes.add(fileFingerprint);
      importedBooks.push(book);
      importedCount++;
      results.push({
        source: resolvedFile,
        title: book.title,
        status: "imported",
        bookId: book.id,
      });
    } catch (err) {
      if (savedBookPath) deleteBookFile(savedBookPath);
      if (savedCoverPath) deleteCoverFile(savedCoverPath);
      failedCount++;
      results.push({
        source: resolvedFile,
        title: entry.title || path.basename(fileName, path.extname(fileName)),
        status: "failed",
        reason: err instanceof Error ? err.message : "导入失败",
      });
    }
  }

  return {
    importedCount,
    skippedCount,
    failedCount,
    importedBooks,
    results,
  };
}

export interface UploadedBookEntry {
  fileName: string;
  mimeType?: string;
  buffer: Buffer;
  title?: string;
  author?: string;
  format?: BookFormat;
  subDir?: string | null;
  tags?: string[];
  cover?: {
    fileName: string;
    mimeType?: string;
    buffer: Buffer;
  } | null;
}

export async function importUploadedBookBatch(
  entries: UploadedBookEntry[],
  options: BatchImportCommonOptions,
  adminUser: UserRecord,
  db?: DatabaseSync
): Promise<BatchImportSummary> {
  const conn = db ?? getDb();
  const visibility: BookVisibility =
    options.visibility && BOOK_VISIBILITIES.includes(options.visibility)
      ? options.visibility
      : "PUBLIC";
  const commonTags = parseTagsInput(options.tags);
  const allowedUserIds =
    visibility === "RESTRICTED" ? options.allowedUserIds ?? [] : [];
  const skipDuplicates = options.skipDuplicates !== false;

  const seenHashes = new Set<string>();
  const categoryCache = new Map<string, number>();
  const importedBooks: BookItem[] = [];
  const results: ImportItemResult[] = [];

  let importedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const entry of entries) {
    const format =
      (entry.format && BOOK_FORMATS.includes(entry.format)
        ? entry.format
        : null) ??
      inferFormatFromFilename(entry.fileName) ??
      inferFormatFromMime(entry.mimeType || "");

    if (!format) {
      failedCount++;
      results.push({
        source: entry.fileName,
        title: entry.title || entry.fileName,
        status: "failed",
        reason: "不支持的电子书格式（仅支持 EPUB、TXT、PDF、MD）",
      });
      continue;
    }

    if (!entry.buffer || entry.buffer.length === 0) {
      failedCount++;
      results.push({
        source: entry.fileName,
        title: entry.title || entry.fileName,
        status: "failed",
        reason: "文件内容为空",
      });
      continue;
    }

    let savedBookPath: string | null = null;
    let savedCoverPath: string | null = null;

    try {
      const fileFingerprint = computeBufferFingerprint(entry.buffer);
      const fallbackName = path.basename(
        entry.fileName,
        path.extname(entry.fileName)
      );

      if (skipDuplicates) {
        if (seenHashes.has(fileFingerprint)) {
          skippedCount++;
          results.push({
            source: entry.fileName,
            title: entry.title || fallbackName,
            status: "skipped",
            reason: "与本批次前序文件重复",
          });
          continue;
        }
        const existing = findExistingBookByFingerprint(fileFingerprint, conn);
        if (existing) {
          seenHashes.add(fileFingerprint);
          skippedCount++;
          results.push({
            source: entry.fileName,
            title: existing.title,
            status: "skipped",
            bookId: existing.id,
            reason: "书库中已存在相同文件",
          });
          continue;
        }
      }

      // Validate optional matched raster cover
      let coverSource: "UPLOAD" | "EPUB" | "GENERATED" = "GENERATED";
      let validatedCover: { buffer: Buffer; ext: string } | null = null;
      if (entry.cover && entry.cover.buffer.length > 0) {
        const check = validateRasterCoverFile(
          entry.cover.fileName,
          entry.cover.mimeType
        );
        if (check.valid) {
          validatedCover = { buffer: entry.cover.buffer, ext: check.ext };
        }
      }

      const parsed =
        format === "TXT"
          ? {
              title: fallbackName,
              author: "未知作者",
              metadata: parseTxtMetadataOnly(entry.buffer, fallbackName),
            }
          : await parseEbookBuffer(format, entry.buffer, fallbackName);
      const meta = parsed.metadata ?? {};
      const title =
        entry.title?.trim() || meta.title?.trim() || parsed.title || fallbackName;
      const author =
        entry.author?.trim() ||
        (parsed.author !== "未知作者" ? parsed.author : meta.author?.trim()) ||
        "未知作者";

      if (validatedCover) {
        savedCoverPath = saveCoverBuffer(
          validatedCover.buffer,
          validatedCover.ext
        );
        coverSource = "UPLOAD";
      } else if (
        meta.coverBuffer &&
        meta.coverBuffer.length > 0
      ) {
        const rawExt = meta.coverExt || "png";
        const check = validateRasterCoverFile(`cover.${rawExt}`);
        savedCoverPath = saveCoverBuffer(
          meta.coverBuffer,
          check.valid ? rawExt : "png"
        );
        coverSource = "EPUB";
      }

      let resolvedCategoryId = options.categoryId ?? null;
      if (options.autoCategoryFromSubDir && entry.subDir?.trim()) {
        resolvedCategoryId = getOrCreateSubDirCategory(
          entry.subDir.trim(),
          categoryCache,
          conn
        );
      }

      const itemTags = Array.from(
        new Set([...commonTags, ...parseTagsInput(entry.tags)])
      );

      const ext =
        path.extname(entry.fileName).replace(".", "").toLowerCase() ||
        format.toLowerCase();
      const savedFile = saveBookBuffer(entry.buffer, ext);
      savedBookPath = savedFile.relativePath;

      const book = createBookRecord(
        {
          title,
          author,
          publisher: meta.publisher ?? null,
          publishDate: meta.publishDate ?? null,
          isbn: meta.isbn ?? null,
          summary: meta.summary ?? null,
          format,
          readStatus: "UNREAD",
          tags: itemTags,
          categoryId: resolvedCategoryId,
          seriesId: options.seriesId ?? null,
          filePath: savedFile.relativePath,
          fileSize: savedFile.fileSize,
          fileFingerprint,
          coverPath: savedCoverPath,
          coverSource,
          visibility,
          allowedUserIds,
          uploadedBy: adminUser.id,
        },
        conn
      );

      seenHashes.add(fileFingerprint);
      importedBooks.push(book);
      importedCount++;
      results.push({
        source: entry.fileName,
        title: book.title,
        status: "imported",
        bookId: book.id,
      });
    } catch (err) {
      if (savedBookPath) deleteBookFile(savedBookPath);
      if (savedCoverPath) deleteCoverFile(savedCoverPath);
      failedCount++;
      results.push({
        source: entry.fileName,
        title: entry.title || entry.fileName,
        status: "failed",
        reason: err instanceof Error ? err.message : "导入失败",
      });
    }
  }

  return {
    importedCount,
    skippedCount,
    failedCount,
    importedBooks,
    results,
  };
}
