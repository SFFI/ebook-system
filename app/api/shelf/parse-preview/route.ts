import path from "node:path";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { inspectDuplicateBookForUser } from "@/lib/books";
import { getDb } from "@/lib/db";
import { computeBufferHash } from "@/lib/import-scanner";
import { parseEbookBuffer, parseTxtMetadataOnly } from "@/lib/parsers";
import { parseEpubMetadataOnly } from "@/lib/parsers/epub";
import { parseMobiMetadataOnly } from "@/lib/parsers/mobi";
import {
  inferFormatFromFilename,
  inferFormatFromMime,
  validateRasterCoverFile,
} from "@/lib/storage";
import { BOOK_FORMATS, type BookFormat } from "@/lib/types";

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json(
      { error: "请使用 multipart/form-data 上传电子书文件进行解析" },
      { status: 400 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "无法解析上传表单" }, { status: 400 });
  }

  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File) || fileEntry.size === 0) {
    return NextResponse.json(
      { error: "请选择电子书文件（支持 EPUB、TXT、PDF、MD、MOBI）" },
      { status: 400 }
    );
  }

  const rawFormatField = String(formData.get("format") ?? "").toUpperCase();
  const inferredFormat =
    (BOOK_FORMATS.includes(rawFormatField as BookFormat)
      ? (rawFormatField as BookFormat)
      : null) ??
    inferFormatFromFilename(fileEntry.name) ??
    inferFormatFromMime(fileEntry.type);

  if (!inferredFormat) {
    return NextResponse.json(
      { error: "不支持的电子书格式，请上传 .epub、.txt、.pdf、.md 或 .mobi 文件" },
      { status: 400 }
    );
  }

  if (fileEntry.size > 120 * 1024 * 1024) {
    return NextResponse.json(
      { error: "文件过大（最大支持 120MB）" },
      { status: 400 }
    );
  }

  const buffer = Buffer.from(await fileEntry.arrayBuffer());
  const fileHash = computeBufferHash(buffer);
  const duplicate = inspectDuplicateBookForUser(auth.user, fileHash, getDb());

  if (duplicate) {
    return NextResponse.json({
      format: inferredFormat,
      title: duplicate.title,
      author: duplicate.author,
      publisher: "",
      publishDate: "",
      isbn: "",
      summary: "",
      hasEmbeddedCover: false,
      totalChapters: null,
      totalPages: null,
      fileHash,
      duplicate,
    });
  }

  const fallbackName = path.basename(fileEntry.name, path.extname(fileEntry.name));

  try {
    if (inferredFormat === "EPUB") {
      const preview = await parseEpubMetadataOnly(buffer);
      const meta = preview.metadata;
      return NextResponse.json({
        format: inferredFormat,
        title: meta.title?.trim() || fallbackName,
        author: meta.author?.trim() || "",
        publisher: meta.publisher?.trim() || "",
        publishDate: meta.publishDate?.trim() || "",
        isbn: meta.isbn?.trim() || "",
        summary: meta.summary?.trim() || "",
        hasEmbeddedCover: preview.hasEmbeddedCover,
        totalChapters: null,
        totalPages: null,
        fileHash,
        duplicate: null,
      });
    }

    if (inferredFormat === "MOBI") {
      const preview = parseMobiMetadataOnly(buffer);
      if (preview.isDrmProtected) {
        return NextResponse.json(
          { error: "该 MOBI 文件包含 DRM 加密，暂不支持解析与导入" },
          { status: 400 }
        );
      }
      const meta = preview.metadata;
      return NextResponse.json({
        format: inferredFormat,
        title: meta.title?.trim() || fallbackName,
        author: meta.author?.trim() || "",
        publisher: meta.publisher?.trim() || "",
        publishDate: meta.publishDate?.trim() || "",
        isbn: meta.isbn?.trim() || "",
        summary: meta.summary?.trim() || "",
        hasEmbeddedCover: preview.hasEmbeddedCover,
        totalChapters: null,
        totalPages: null,
        fileHash,
        duplicate: null,
      });
    }

    if (inferredFormat === "TXT") {
      const meta = parseTxtMetadataOnly(buffer, fallbackName);
      return NextResponse.json({
        format: inferredFormat,
        title: meta.title?.trim() || fallbackName,
        author: "",
        publisher: "",
        publishDate: "",
        isbn: "",
        summary: "",
        hasEmbeddedCover: false,
        totalChapters: null,
        totalPages: null,
        fileHash,
        duplicate: null,
      });
    }

    const parsed = await parseEbookBuffer(inferredFormat, buffer, fallbackName);
    const meta = parsed.metadata ?? {};
    const rawCoverExt = meta.coverExt || "png";
    const hasEmbeddedCover = Boolean(
      meta.coverBuffer &&
        meta.coverBuffer.length > 0 &&
        validateRasterCoverFile(`cover.${rawCoverExt}`).valid
    );

    const extractedTitle =
      meta.title?.trim() ||
      (parsed.title !== "未命名文档" && parsed.title !== "未命名 PDF"
        ? parsed.title.trim()
        : "") ||
      fallbackName;

    const extractedAuthor =
      (parsed.author && parsed.author !== "未知作者"
        ? parsed.author.trim()
        : "") ||
      meta.author?.trim() ||
      "";

    return NextResponse.json({
      format: inferredFormat,
      title: extractedTitle,
      author: extractedAuthor,
      publisher: meta.publisher?.trim() || "",
      publishDate: meta.publishDate?.trim() || "",
      isbn: meta.isbn?.trim() || "",
      summary: meta.summary?.trim() || "",
      hasEmbeddedCover,
      totalChapters: parsed.chapters.length,
      totalPages: parsed.totalPages ?? null,
      fileHash,
      duplicate: null,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: `解析电子书文件失败：${err instanceof Error ? err.message : "文件损坏或格式不符"}`,
      },
      { status: 400 }
    );
  }
}
