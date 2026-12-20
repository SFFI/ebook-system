import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  importUploadedBookBatch,
  type UploadedBookEntry,
} from "@/lib/import-scanner";
import { BOOK_FORMATS, BOOK_VISIBILITIES, type BookFormat, type BookVisibility } from "@/lib/types";

interface EntryMetaInput {
  title?: string;
  author?: string;
  format?: BookFormat;
  subDir?: string | null;
  tags?: string[];
  coverFieldName?: string | null;
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json(
      { error: "请使用 multipart/form-data 批量上传电子书文件" },
      { status: 400 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "无法解析上传表单" }, { status: 400 });
  }

  const files = formData
    .getAll("files")
    .filter((f): f is File => f instanceof File && f.size > 0);

  if (files.length === 0) {
    return NextResponse.json(
      { error: "请至少选择一本电子书文件" },
      { status: 400 }
    );
  }
  if (files.length > 200) {
    return NextResponse.json(
      { error: "单次批量上传最多支持 200 本电子书" },
      { status: 400 }
    );
  }

  let metaList: EntryMetaInput[] = [];
  const rawEntriesJson = formData.get("entriesJson");
  if (typeof rawEntriesJson === "string" && rawEntriesJson.trim()) {
    try {
      const parsed = JSON.parse(rawEntriesJson);
      if (Array.isArray(parsed)) {
        metaList = parsed as EntryMetaInput[];
      }
    } catch {
      // ignore malformed metadata and fall back to filenames
    }
  }

  const rawVisibility = String(formData.get("visibility") ?? "PUBLIC").toUpperCase();
  const visibility: BookVisibility = BOOK_VISIBILITIES.includes(
    rawVisibility as BookVisibility
  )
    ? (rawVisibility as BookVisibility)
    : "PUBLIC";

  let allowedUserIds: number[] = [];
  const rawAllowed = formData.get("allowedUserIds");
  if (typeof rawAllowed === "string" && rawAllowed.trim()) {
    try {
      const parsed = JSON.parse(rawAllowed);
      if (Array.isArray(parsed)) {
        allowedUserIds = parsed
          .map((x) => Number(x))
          .filter((x) => Number.isInteger(x) && x > 0);
      }
    } catch {
      allowedUserIds = [];
    }
  }

  const rawTags = formData.get("tags");
  const tags =
    typeof rawTags === "string"
      ? rawTags
          .split(/[,，、;；]+/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

  const rawCat = formData.get("categoryId");
  const rawSeries = formData.get("seriesId");
  const autoCategoryFromSubDir = formData.get("autoCategoryFromSubDir") === "true";
  const skipDuplicates = formData.get("skipDuplicates") !== "false";

  const uploadedEntries: UploadedBookEntry[] = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const meta = metaList[i] ?? {};
    let cover: UploadedBookEntry["cover"] = null;
    if (meta.coverFieldName) {
      const coverFile = formData.get(meta.coverFieldName);
      if (coverFile instanceof File && coverFile.size > 0) {
        cover = {
          fileName: coverFile.name,
          mimeType: coverFile.type,
          buffer: Buffer.from(await coverFile.arrayBuffer()),
        };
      }
    }

    uploadedEntries.push({
      fileName: file.name,
      mimeType: file.type,
      buffer: Buffer.from(await file.arrayBuffer()),
      title: typeof meta.title === "string" ? meta.title : undefined,
      author: typeof meta.author === "string" ? meta.author : undefined,
      format:
        typeof meta.format === "string" &&
        BOOK_FORMATS.includes(meta.format as BookFormat)
          ? (meta.format as BookFormat)
          : undefined,
      subDir: typeof meta.subDir === "string" ? meta.subDir : null,
      tags: Array.isArray(meta.tags)
        ? meta.tags.filter((t): t is string => typeof t === "string")
        : undefined,
      cover,
    });
  }

  try {
    const summary = await importUploadedBookBatch(
      uploadedEntries,
      {
        categoryId: rawCat && String(rawCat).trim() ? Number(rawCat) : null,
        seriesId: rawSeries && String(rawSeries).trim() ? Number(rawSeries) : null,
        visibility,
        allowedUserIds,
        tags,
        autoCategoryFromSubDir,
        skipDuplicates,
      },
      auth.user,
      getDb()
    );

    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "批量上传导入失败" },
      { status: 400 }
    );
  }
}
