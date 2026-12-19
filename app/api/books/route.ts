import path from "node:path";
import { NextResponse } from "next/server";
import { requireApiAdmin, requireApiUser } from "@/lib/auth";
import {
  createBookRecord,
  listBooksForUser,
  parseTagsInput,
  type BookListFilters,
} from "@/lib/books";
import { getDb } from "@/lib/db";
import { parseEbookBuffer } from "@/lib/parsers";
import {
  inferFormatFromFilename,
  inferFormatFromMime,
  saveBookBuffer,
  saveCoverBuffer,
  sanitizeExt,
} from "@/lib/storage";
import {
  BOOK_FORMATS,
  BOOK_READ_STATUSES,
  BOOK_VISIBILITIES,
  type BookFormat,
  type BookReadStatus,
  type BookVisibility,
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

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const formatParam = searchParams.get("format");
  const readStatusParam = searchParams.get("readStatus");
  const visibilityParam = searchParams.get("visibility");
  const sortParam = searchParams.get("sort");
  const minRatingParam = searchParams.get("minRating");
  const categoryIdParam = searchParams.get("categoryId");
  const seriesIdParam = searchParams.get("seriesId");
  const pageParam = searchParams.get("page");
  const pageSizeParam = searchParams.get("pageSize");

  const filters: BookListFilters = {
    q: searchParams.get("q") || undefined,
    tag: searchParams.get("tag") || undefined,
    categoryId: categoryIdParam ? Number(categoryIdParam) : undefined,
    seriesId: seriesIdParam ? Number(seriesIdParam) : undefined,
    minRating: minRatingParam !== null && minRatingParam !== "" ? Number(minRatingParam) : undefined,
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
    sort:
      sortParam && ["recent", "rating", "publishDate", "title", "seriesOrder"].includes(sortParam)
        ? (sortParam as BookListFilters["sort"])
        : "recent",
    page: pageParam ? Number(pageParam) : undefined,
    pageSize: pageSizeParam ? Number(pageSizeParam) : undefined,
  };

  const result = listBooksForUser(auth.user, filters, getDb());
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
      { error: "请上传电子书文件（支持 EPUB、TXT、PDF、MD）" },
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
      { error: "不支持的电子书格式，请上传 .epub、.txt、.pdf 或 .md 文件" },
      { status: 400 }
    );
  }

  const fileBuffer = Buffer.from(await fileEntry.arrayBuffer());
  const fileExt =
    path.extname(fileEntry.name).replace(".", "").toLowerCase() ||
    inferredFormat.toLowerCase();
  const savedFile = saveBookBuffer(fileBuffer, fileExt);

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
    const parsed = await parseEbookBuffer(inferredFormat, fileBuffer);
    parsedMeta = parsed.metadata ?? {
      title: parsed.title !== "未命名文档" && parsed.title !== "未命名 PDF" ? parsed.title : undefined,
      author: parsed.author !== "未知作者" ? parsed.author : undefined,
    };
  } catch (err) {
    return NextResponse.json(
      {
        error: `解析电子书文件失败：${err instanceof Error ? err.message : "文件损坏或格式不符"}`,
      },
      { status: 400 }
    );
  }

  // Cover: prefer explicit upload, else EPUB auto-extracted cover
  let coverPath: string | null = null;
  let coverSource: "UPLOAD" | "EPUB" | "GENERATED" = "GENERATED";
  const coverEntry = formData.get("cover");
  if (coverEntry instanceof File && coverEntry.size > 0) {
    const coverBuf = Buffer.from(await coverEntry.arrayBuffer());
    coverPath = saveCoverBuffer(coverBuf, sanitizeExt(coverEntry.name, "png"));
    coverSource = "UPLOAD";
  } else if (parsedMeta.coverBuffer && parsedMeta.coverBuffer.length > 0) {
    coverPath = saveCoverBuffer(parsedMeta.coverBuffer, parsedMeta.coverExt || "png");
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "创建书籍失败" },
      { status: 400 }
    );
  }
}
