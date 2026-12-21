import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { BookFormat } from "./types";

const MIME_BY_EXT: Record<string, string> = {
  epub: "application/epub+zip",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  markdown: "text/markdown; charset=utf-8",
  pdf: "application/pdf",
  mobi: "application/x-mobipocket-ebook",
  prc: "application/x-mobipocket-ebook",
  azw3: "application/vnd.amazon.ebook",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};

export function getBooksDir(): string {
  return path.resolve(process.cwd(), "data", "books");
}

export function getCoversDir(): string {
  return path.resolve(process.cwd(), "public", "uploads", "covers");
}

export function inferFormatFromFilename(filename: string): BookFormat | null {
  const ext = path.extname(filename).toLowerCase().replace(".", "");
  if (ext === "epub") return "EPUB";
  if (ext === "txt") return "TXT";
  if (ext === "pdf") return "PDF";
  if (ext === "md" || ext === "markdown") return "MD";
  if (ext === "mobi" || ext === "prc") return "MOBI";
  if (ext === "azw3") return "AZW3";
  return null;
}

export function inferFormatFromMime(mimeType: string): BookFormat | null {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("epub")) return "EPUB";
  if (normalized.includes("pdf")) return "PDF";
  if (normalized.includes("markdown")) return "MD";
  if (
    normalized.includes("vnd.amazon.ebook") ||
    normalized.includes("x-azw3")
  ) {
    return "AZW3";
  }
  if (
    normalized.includes("mobipocket") ||
    normalized.includes("amazon.ebook") ||
    normalized.includes("x-mobi")
  ) {
    return "MOBI";
  }
  if (normalized.includes("text/plain")) return "TXT";
  return null;
}

export function sanitizeExt(filename: string, fallback: string): string {
  const raw = path.extname(filename).toLowerCase().replace(/[^a-z0-9]/g, "");
  return raw || fallback;
}

export function saveBookBuffer(buffer: Buffer, ext: string): { relativePath: string; fileSize: number } {
  const dir = getBooksDir();
  fs.mkdirSync(dir, { recursive: true });
  const safeExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  const filename = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${safeExt}`;
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, buffer);
  return {
    relativePath: filename,
    fileSize: buffer.length,
  };
}

export function resolveBookFilePath(storedPath: string): string {
  const dir = getBooksDir();
  const resolved = path.resolve(dir, path.basename(storedPath));
  return resolved;
}

export function deleteBookFile(storedPath: string | null | undefined): void {
  if (!storedPath) return;
  const fullPath = resolveBookFilePath(storedPath);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

const ALLOWED_COVER_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const ALLOWED_COVER_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

export function validateRasterCoverFile(
  filename: string,
  mimeType?: string
): { valid: true; ext: string } | { valid: false; error: string } {
  const ext = path.extname(filename).toLowerCase().replace(/[^a-z0-9]/g, "");
  const mime = (mimeType || "").toLowerCase().trim();

  if (!ALLOWED_COVER_EXTS.has(ext)) {
    return {
      valid: false,
      error: "封面仅支持 PNG、JPG、WebP、GIF 光栅图片格式",
    };
  }
  if (mime && !ALLOWED_COVER_MIMES.has(mime)) {
    return {
      valid: false,
      error: "封面文件类型无效，仅支持 PNG、JPG、WebP、GIF",
    };
  }
  return { valid: true, ext };
}

export function saveCoverBuffer(buffer: Buffer, ext: string): string {
  const dir = getCoversDir();
  fs.mkdirSync(dir, { recursive: true });
  const rawExt = ext.toLowerCase().replace(/[^a-z0-9]/g, "");
  const safeExt = ALLOWED_COVER_EXTS.has(rawExt) ? rawExt : "png";
  const filename = `cover-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${safeExt}`;
  const fullPath = path.join(dir, filename);
  fs.writeFileSync(fullPath, buffer);
  return `/uploads/covers/${filename}`;
}

export function deleteCoverFile(coverPath: string | null | undefined): void {
  if (!coverPath || !coverPath.startsWith("/uploads/covers/")) return;
  const filename = path.basename(coverPath);
  const fullPath = path.join(getCoversDir(), filename);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

export function getMimeType(filenameOrFormat: string): string {
  const clean = filenameOrFormat.toLowerCase().replace(".", "");
  return MIME_BY_EXT[clean] || "application/octet-stream";
}
