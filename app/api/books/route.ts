import path from "node:path";
import { NextResponse } from "next/server";
import { getApiUserOptional, requireApiAdmin } from "@/lib/auth";
import {
  createBookRecord,
  listBooksForUser,
  parseTagsInput,
  type BookListFilters,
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
  PUBLISH_REQUEST_STATUSES,
  type BookFormat,
  type BookReadStatus,
  type BookVisibility,
  type PublishRequestStatus,
} from "@/lib/types";

function parseOptionalNumber(raw: FormDataEntryValue | null): number | null {
  if (raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function parseOptionalInt(raw: FormDataEntryValue | null): number | null {
  if (raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseUserIdsField(raw: FormDataEntryValue | null): number[] {
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((x) => Number(x))
        .filter((x) => Number.isInteger(x) && x > 0);
    }
  } catch {
    return raw
      .split(/[,，\s]+/)
      .map((x) => Number(x))
      .filter((x) => Number.isInteger(x) && x > 0);
  }
  return [];
}

function parsePositiveIntParam(raw: string | null): number | undefined {
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function parseFiniteNumberParam(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(request: Request) {
  const user = (await getApiUserOptional(request)) ?? PUBLIC_READER_ACTOR;

  const { searchParams } = new URL(request.url);
  const formatParam = searchParams.get("format");
  const readStatusParam = searchParams.get("readStatus");
  const visibilityParam = searchParams.get("visibility");
  const publishRequestStatusParam = searchParams.get("publishRequestStatus");
  const sortParam = searchParams.get("sort");
  const minRatingParam = searchParams.get("minRating");
  const categoryIdParam = searchParams.get("categoryId");
  const seriesIdParam = searchParams.get("seriesId");
  const pageParam = searchParams.get("page");
  const pageSizeParam = searchParams.get("pageSize");

  const filters: BookListFilters = {
    q: searchParams.get("q") || undefined,
    tag: searchParams.get("tag") || undefined,
    categoryId: parsePositiveIntParam(categoryIdParam),
    seriesId: parsePositiveIntParam(seriesIdParam),
    minRating: parseFiniteNumberParam(minRatingParam),
    format:
      formatParam && BOOK_FORMATS.includes(formatParam as BookFormat)
        ? (formatParam as BookFormat)
        : undefined,
    readStatus:
      readStatusParam && BOOK_READ_STATUSES.includes(readStatusParam as BookReadStatus)
        ? (readStatusParam as BookReadStatus)
        : undefined,
    visibility:
      visibilityParam && BOOK_VISIBILITIES.includes(visibilityParam as BookVisibility)
        ? (visibilityParam as BookVisibility)
        : undefined,
    publishRequestStatus:
      publishRequestStatusParam &&
      PUBLISH_REQUEST_STATUSES.includes(
        publishRequestStatusParam as PublishRequestStatus
      )
        ? (publishRequestStatusParam as PublishRequestStatus)
        : undefined,
    sort:
      sortParam && ["recent", "rating", "publishDate", "title", "seriesOrder"].includes(sortParam)
        ? (sortParam as BookListFilters["sort"])
        : "recent",
    page: parsePositiveIntParam(pageParam),
    pageSize: parsePositiveIntParam(pageSizeParam),
  };

  const result = listBooksForUser(user, filters, getDb());
  return NextResponse.json(result);
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json(
      { error: "请使用 multipart/form-data 上传电子书文件" },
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
      { error: "请上传电子书文件（支持 EPUB、TXT、PDF、MD、MOBI、AZW3）" },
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
      { error: "不支持的电子书格式，请上传 .epub、.txt、.pdf、.md、.mobi 或 .azw3 文件" },
      { status: 400 }
    );
  }

  if (fileEntry.size > 120 * 1024 * 1024) {
    return NextResponse.json(
      { error: "电子书文件超过上传上限（最大支持 120MB）" },
      { status: 400 }
    );
  }

  // Cover: validate raster format BEFORE writing files to disk
  const coverEntry = formData.get("cover");
  let uploadedCoverBuffer: Buffer | null = null;
  let uploadedCoverExt = "png";
  if (coverEntry instanceof File && coverEntry.size > 0) {
    const check = validateRasterCoverFile(coverEntry.name, coverEntry.type);
    if (!check.valid) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
    uploadedCoverBuffer = Buffer.from(await coverEntry.arrayBuffer());
    uploadedCoverExt = check.ext;
  }

  const fileBuffer = Buffer.from(await fileEntry.arrayBuffer());

  let parsedMeta: {
    title?: string;
    author?: string;
    summary?: string;
    publisher?: string;
    publishDate?: string;
    isbn?: string;
    coverBuffer?: Buffer;
    coverExt?: string;
  } = {};

  try {
    if (inferredFormat === "TXT") {
      const fallbackName = path.basename(
        fileEntry.name,
        path.extname(fileEntry.name)
      );
      parsedMeta = parseTxtMetadataOnly(fileBuffer, fallbackName);
    } else if (inferredFormat === "AZW3") {
      const parsed = await parseMobiBuffer(fileBuffer, undefined, "AZW3");
      parsedMeta = parsed.metadata ?? {
        title: parsed.title !== "未命名 AZW3" ? parsed.title : undefined,
        author: parsed.author !== "未知作者" ? parsed.author : undefined,
      };
    } else {
      const parsed = await parseEbookBuffer(inferredFormat, fileBuffer);
      parsedMeta = parsed.metadata ?? {
        title:
          parsed.title !== "未命名文档" && parsed.title !== "未命名 PDF"
            ? parsed.title
            : undefined,
        author: parsed.author !== "未知作者" ? parsed.author : undefined,
      };
    }
  } catch (err) {
    return NextResponse.json(
      {
        error: `解析电子书文件失败：${err instanceof Error ? err.message : "文件损坏或格式不符"}`,
      },
      { status: 400 }
    );
  }

  const fileExt =
    path.extname(fileEntry.name).replace(".", "").toLowerCase() ||
    inferredFormat.toLowerCase();
  const savedFile = saveBookBuffer(fileBuffer, fileExt);

  let coverPath: string | null = null;
  let coverSource: "UPLOAD" | "EPUB" | "GENERATED" = "GENERATED";
  if (uploadedCoverBuffer) {
    coverPath = saveCoverBuffer(uploadedCoverBuffer, uploadedCoverExt);
    coverSource = "UPLOAD";
  } else if (parsedMeta.coverBuffer && parsedMeta.coverBuffer.length > 0) {
    const rawCoverExt = parsedMeta.coverExt || "png";
    coverPath = saveCoverBuffer(
      parsedMeta.coverBuffer,
      validateRasterCoverFile(`cover.${rawCoverExt}`).valid ? rawCoverExt : "png"
    );
    coverSource = "EPUB";
  }

  const rawTitle = String(formData.get("title") ?? "").trim();
  const fallbackName = path.basename(fileEntry.name, path.extname(fileEntry.name));
  const title = rawTitle || parsedMeta.title?.trim() || fallbackName;

  const rawAuthor = String(formData.get("author") ?? "").trim();
  const author = rawAuthor || parsedMeta.author?.trim() || "未知作者";

  const rawSubtitle = String(formData.get("subtitle") ?? "").trim();
  const rawPublisher = String(formData.get("publisher") ?? "").trim();
  const rawPublishDate = String(formData.get("publishDate") ?? "").trim();
  const rawIsbn = String(formData.get("isbn") ?? "").trim();
  const rawSummary = String(formData.get("summary") ?? "").trim();
  const rawReadStatus = String(formData.get("readStatus") ?? "").trim();
  const rawVisibility = String(formData.get("visibility") ?? "PUBLIC").toUpperCase();
  const rawTags = formData.get("tags");
  const rawCategoryId = parseOptionalInt(formData.get("categoryId"));
  const rawSeriesId = parseOptionalInt(formData.get("seriesId"));
  const rawSeriesOrder = parseOptionalInt(formData.get("seriesOrder"));
  const rawRating = parseOptionalNumber(formData.get("rating"));
  const allowedUserIds = parseUserIdsField(formData.get("allowedUserIds"));

  try {
    const book = createBookRecord(
      {
        title,
        subtitle: rawSubtitle || null,
        author,
        rating: rawRating,
        publisher: rawPublisher || parsedMeta.publisher || null,
        publishDate: rawPublishDate || parsedMeta.publishDate || null,
        isbn: rawIsbn || parsedMeta.isbn || null,
        format: inferredFormat,
        readStatus: BOOK_READ_STATUSES.includes(rawReadStatus as BookReadStatus)
          ? (rawReadStatus as BookReadStatus)
          : "UNREAD",
        tags: parseTagsInput(rawTags),
        categoryId: rawCategoryId,
        seriesId: rawSeriesId,
        seriesOrder: rawSeriesOrder,
        summary: rawSummary || parsedMeta.summary || null,
        filePath: savedFile.relativePath,
        fileSize: savedFile.fileSize,
        fileHash: computeBufferHash(fileBuffer),
        fileFingerprint: computeBufferFingerprint(fileBuffer),
        coverPath,
        coverSource,
        visibility: BOOK_VISIBILITIES.includes(rawVisibility as BookVisibility)
          ? (rawVisibility as BookVisibility)
          : "PUBLIC",
        allowedUserIds,
        uploadedBy: auth.user.id,
      },
      getDb()
    );

    return NextResponse.json({ book }, { status: 201 });
  } catch (err) {
    deleteBookFile(savedFile.relativePath);
    if (coverPath) deleteCoverFile(coverPath);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "创建书籍失败" },
      { status: 400 }
    );
  }
}
