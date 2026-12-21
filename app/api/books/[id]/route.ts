import path from "node:path";
import { NextResponse } from "next/server";
import { getApiUserOptional, requireApiAdmin } from "@/lib/auth";
import {
  clearBookContentCache,
  deleteBookRecord,
  getBookDetailForUserByPublicId,
  parseTagsInput,
  updateBookRecord,
  type UpdateBookInput,
} from "@/lib/books";
import { getDb } from "@/lib/db";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import {
  computeBufferFingerprint,
  computeBufferHash,
} from "@/lib/import-scanner";
import { parseEbookBuffer, parseMobiBuffer, parseTxtMetadataOnly } from "@/lib/parsers";
import {
  deleteBookFile,
  deleteCoverFile,
  inferFormatFromFilename,
  inferFormatFromMime,
  saveBookBuffer,
  saveCoverBuffer,
  validateRasterCoverFile,
} from "@/lib/storage";
import {
  BOOK_FORMATS,
  BOOK_READ_STATUSES,
  BOOK_VISIBILITIES,
  type BookFormat,
  type BookReadStatus,
  type BookVisibility,
} from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(request: Request, context: RouteContext) {
  const user = await getApiUserOptional(request);
  const actor = user ?? PUBLIC_READER_ACTOR;

  const { id: rawId } = await context.params;
  const result = getBookDetailForUserByPublicId(actor, rawId, getDb());
  if (result.status === "not_found") {
    return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return NextResponse.json(
      { error: user ? "您暂无权限查看此书" : "请先登录后访问此书" },
      { status: user ? 403 : 401 }
    );
  }

  return NextResponse.json({
    book: result.book,
    allowedUserIds: result.allowedUserIds,
    seriesVolumes: result.seriesVolumes,
    notes: result.notes,
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  const contentType = request.headers.get("content-type") || "";
  let createdBookPath: string | null = null;
  let createdCoverPath: string | null = null;

  try {
    let patch: UpdateBookInput = {};

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      if (formData.has("title")) patch.title = String(formData.get("title") ?? "");
      if (formData.has("subtitle")) patch.subtitle = String(formData.get("subtitle") ?? "") || null;
      if (formData.has("author")) patch.author = String(formData.get("author") ?? "");
      if (formData.has("publisher")) patch.publisher = String(formData.get("publisher") ?? "") || null;
      if (formData.has("publishDate")) patch.publishDate = String(formData.get("publishDate") ?? "") || null;
      if (formData.has("isbn")) patch.isbn = String(formData.get("isbn") ?? "") || null;
      if (formData.has("summary")) patch.summary = String(formData.get("summary") ?? "") || null;

      if (formData.has("rating")) {
        const raw = String(formData.get("rating") ?? "").trim();
        patch.rating = raw === "" ? null : Number(raw);
      }
      if (formData.has("categoryId")) {
        const raw = String(formData.get("categoryId") ?? "").trim();
        patch.categoryId = raw === "" ? null : Number(raw);
      }
      if (formData.has("seriesId")) {
        const raw = String(formData.get("seriesId") ?? "").trim();
        patch.seriesId = raw === "" ? null : Number(raw);
      }
      if (formData.has("seriesOrder")) {
        const raw = String(formData.get("seriesOrder") ?? "").trim();
        patch.seriesOrder = raw === "" ? null : Number(raw);
      }
      if (formData.has("tags")) {
        patch.tags = parseTagsInput(formData.get("tags"));
      }
      if (formData.has("readStatus")) {
        const raw = String(formData.get("readStatus") ?? "") as BookReadStatus;
        if (BOOK_READ_STATUSES.includes(raw)) patch.readStatus = raw;
      }
      if (formData.has("visibility")) {
        const raw = String(formData.get("visibility") ?? "").toUpperCase() as BookVisibility;
        if (BOOK_VISIBILITIES.includes(raw)) patch.visibility = raw;
      }
      if (formData.has("allowedUserIds")) {
        const raw = String(formData.get("allowedUserIds") ?? "[]");
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            patch.allowedUserIds = parsed
              .map((x) => Number(x))
              .filter((x) => Number.isInteger(x) && x > 0);
          }
        } catch {
          // ignore malformed list
        }
      }
      if (formData.get("removeCover") === "true") {
        patch.removeCover = true;
      }

      const cover = formData.get("cover");
      if (cover instanceof File && cover.size > 0) {
        const check = validateRasterCoverFile(cover.name, cover.type);
        if (!check.valid) {
          return NextResponse.json({ error: check.error }, { status: 400 });
        }
        const buf = Buffer.from(await cover.arrayBuffer());
        createdCoverPath = saveCoverBuffer(buf, check.ext);
        patch.coverPath = createdCoverPath;
        patch.coverSource = "UPLOAD";
      }

      const file = formData.get("file");
      if (file instanceof File && file.size > 0) {
        const rawFormat = String(formData.get("format") ?? "").toUpperCase() as BookFormat;
        const format =
          (BOOK_FORMATS.includes(rawFormat) ? rawFormat : null) ??
          inferFormatFromFilename(file.name) ??
          inferFormatFromMime(file.type);
        if (!format) {
          if (createdCoverPath) deleteCoverFile(createdCoverPath);
          return NextResponse.json(
            { error: "不支持的电子书格式" },
            { status: 400 }
          );
        }
        const buf = Buffer.from(await file.arrayBuffer());
        try {
          if (format === "TXT") {
            parseTxtMetadataOnly(buf, file.name);
          } else if (format === "AZW3") {
            await parseMobiBuffer(buf, file.name, "AZW3");
          } else {
            await parseEbookBuffer(format, buf);
          }
        } catch (err) {
          if (createdCoverPath) deleteCoverFile(createdCoverPath);
          return NextResponse.json(
            {
              error: `解析电子书文件失败：${err instanceof Error ? err.message : "文件损坏或格式不符"}`,
            },
            { status: 400 }
          );
        }
        const ext =
          path.extname(file.name).replace(".", "").toLowerCase() ||
          format.toLowerCase();
        const saved = saveBookBuffer(buf, ext);
        createdBookPath = saved.relativePath;
        patch.format = format;
        patch.filePath = saved.relativePath;
        patch.fileSize = saved.fileSize;
        patch.fileHash = computeBufferHash(buf);
        patch.fileFingerprint = computeBufferFingerprint(buf);
      } else if (formData.has("format")) {
        const rawFormat = String(formData.get("format") ?? "").toUpperCase() as BookFormat;
        if (BOOK_FORMATS.includes(rawFormat)) patch.format = rawFormat;
      }
    } else {
      const body = (await request.json()) as Record<string, unknown>;
      if (body.title !== undefined) patch.title = String(body.title);
      if (body.subtitle !== undefined) patch.subtitle = body.subtitle === null ? null : String(body.subtitle);
      if (body.author !== undefined) patch.author = String(body.author);
      if (body.rating !== undefined) patch.rating = body.rating === null || body.rating === "" ? null : Number(body.rating);
      if (body.publisher !== undefined) patch.publisher = body.publisher === null ? null : String(body.publisher);
      if (body.publishDate !== undefined) patch.publishDate = body.publishDate === null ? null : String(body.publishDate);
      if (body.isbn !== undefined) patch.isbn = body.isbn === null ? null : String(body.isbn);
      if (body.format !== undefined && BOOK_FORMATS.includes(String(body.format).toUpperCase() as BookFormat)) {
        patch.format = String(body.format).toUpperCase() as BookFormat;
      }
      if (body.readStatus !== undefined && BOOK_READ_STATUSES.includes(String(body.readStatus) as BookReadStatus)) {
        patch.readStatus = String(body.readStatus) as BookReadStatus;
      }
      if (body.tags !== undefined) patch.tags = parseTagsInput(body.tags);
      if (body.categoryId !== undefined) patch.categoryId = body.categoryId === null || body.categoryId === "" ? null : Number(body.categoryId);
      if (body.seriesId !== undefined) patch.seriesId = body.seriesId === null || body.seriesId === "" ? null : Number(body.seriesId);
      if (body.seriesOrder !== undefined) patch.seriesOrder = body.seriesOrder === null || body.seriesOrder === "" ? null : Number(body.seriesOrder);
      if (body.summary !== undefined) patch.summary = body.summary === null ? null : String(body.summary);
      if (body.removeCover === true) patch.removeCover = true;
      if (body.visibility !== undefined && BOOK_VISIBILITIES.includes(String(body.visibility).toUpperCase() as BookVisibility)) {
        patch.visibility = String(body.visibility).toUpperCase() as BookVisibility;
      }
      if (Array.isArray(body.allowedUserIds)) {
        patch.allowedUserIds = body.allowedUserIds
          .map((x) => Number(x))
          .filter((x) => Number.isInteger(x) && x > 0);
      }
    }

    const db = getDb();
    const book = updateBookRecord(id, patch, db);
    clearBookContentCache(id);

    const detail = getBookDetailForUserByPublicId(auth.user, book.publicId, db);
    return NextResponse.json({
      book,
      allowedUserIds: detail.status === "ok" ? detail.allowedUserIds : [],
    });
  } catch (err) {
    if (createdBookPath) deleteBookFile(createdBookPath);
    if (createdCoverPath) deleteCoverFile(createdCoverPath);
    const msg = err instanceof Error ? err.message : "更新书籍失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  try {
    deleteBookRecord(id, getDb());
    clearBookContentCache(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "删除书籍失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}
