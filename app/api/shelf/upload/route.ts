import path from "node:path";
import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { parseTagsInput, uploadReaderBook } from "@/lib/books";
import { getDb } from "@/lib/db";
import {
  inferFormatFromFilename,
  inferFormatFromMime,
  validateRasterCoverFile,
} from "@/lib/storage";
import {
  BOOK_FORMATS,
  SHELF_STATUSES,
  type BookFormat,
  type ShelfStatus,
} from "@/lib/types";

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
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
      { error: "请上传电子书文件（支持 EPUB、TXT、PDF、MD、MOBI）" },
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
      { error: "电子书文件超过上传上限（最大支持 120MB）" },
      { status: 400 }
    );
  }

  const coverEntry = formData.get("cover");
  let coverBuffer: Buffer | null = null;
  let coverExt = "png";
  if (coverEntry instanceof File && coverEntry.size > 0) {
    const check = validateRasterCoverFile(coverEntry.name, coverEntry.type);
    if (!check.valid) {
      return NextResponse.json({ error: check.error }, { status: 400 });
    }
    coverBuffer = Buffer.from(await coverEntry.arrayBuffer());
    coverExt = check.ext;
  }

  const fileBuffer = Buffer.from(await fileEntry.arrayBuffer());
  const fileExt =
    path.extname(fileEntry.name).replace(".", "").toLowerCase() ||
    inferredFormat.toLowerCase();

  const rawRequestPublic = String(formData.get("requestPublic") ?? "").toLowerCase();
  const requestPublic =
    rawRequestPublic === "true" ||
    rawRequestPublic === "1" ||
    rawRequestPublic === "on";

  const rawShelfStatus = String(formData.get("shelfStatus") ?? "").toUpperCase();
  const shelfStatus: ShelfStatus | undefined = SHELF_STATUSES.includes(
    rawShelfStatus as ShelfStatus
  )
    ? (rawShelfStatus as ShelfStatus)
    : undefined;

  try {
    const result = await uploadReaderBook(
      {
        user: auth.user,
        fileBuffer,
        fileExt,
        format: inferredFormat,
        title: String(formData.get("title") ?? "").trim() || undefined,
        author: String(formData.get("author") ?? "").trim() || undefined,
        publisher: String(formData.get("publisher") ?? "").trim() || null,
        publishDate: String(formData.get("publishDate") ?? "").trim() || null,
        isbn: String(formData.get("isbn") ?? "").trim() || null,
        summary: String(formData.get("summary") ?? "").trim() || null,
        tags: parseTagsInput(formData.get("tags")),
        coverBuffer,
        coverExt,
        requestPublic,
        shelfStatus,
      },
      getDb()
    );

    return NextResponse.json(result, {
      status: result.outcome === "created" ? 201 : 200,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "上传书籍失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
