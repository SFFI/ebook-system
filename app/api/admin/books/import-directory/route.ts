import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { importScannedLocalBooks } from "@/lib/import-scanner";
import { BOOK_VISIBILITIES, type BookVisibility } from "@/lib/types";

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const {
    items,
    categoryId,
    seriesId,
    visibility: rawVisibility,
    allowedUserIds,
    tags,
    autoCategoryFromSubDir,
    skipDuplicates,
  } = body as {
    items?: unknown;
    categoryId?: unknown;
    seriesId?: unknown;
    visibility?: unknown;
    allowedUserIds?: unknown;
    tags?: unknown;
    autoCategoryFromSubDir?: unknown;
    skipDuplicates?: unknown;
  };

  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json(
      { error: "请至少选择一本需要导入的电子书" },
      { status: 400 }
    );
  }

  if (items.length > 500) {
    return NextResponse.json(
      { error: "单次最多导入 500 本电子书" },
      { status: 400 }
    );
  }

  const visibility: BookVisibility =
    typeof rawVisibility === "string" &&
    BOOK_VISIBILITIES.includes(rawVisibility.toUpperCase() as BookVisibility)
      ? (rawVisibility.toUpperCase() as BookVisibility)
      : "PUBLIC";

  const parsedItems = items
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((item) => ({
      filePath: String(item.filePath ?? ""),
      siblingCoverPath:
        typeof item.siblingCoverPath === "string"
          ? item.siblingCoverPath
          : null,
      subDir: typeof item.subDir === "string" ? item.subDir : null,
      title: typeof item.title === "string" ? item.title : undefined,
      author: typeof item.author === "string" ? item.author : undefined,
      tags: Array.isArray(item.tags)
        ? item.tags.filter((t): t is string => typeof t === "string")
        : undefined,
    }));

  const parseOptionalPositiveInt = (val: unknown): number | null => {
    if (val === null || val === undefined || val === "") return null;
    const n = Number(val);
    return Number.isInteger(n) && n > 0 ? n : null;
  };

  try {
    const summary = await importScannedLocalBooks(
      parsedItems,
      {
        categoryId: parseOptionalPositiveInt(categoryId),
        seriesId: parseOptionalPositiveInt(seriesId),
        visibility,
        allowedUserIds: Array.isArray(allowedUserIds)
          ? allowedUserIds
              .map((x) => Number(x))
              .filter((x) => Number.isInteger(x) && x > 0)
          : [],
        tags: Array.isArray(tags)
          ? tags.filter((t): t is string => typeof t === "string")
          : typeof tags === "string"
            ? [tags]
            : [],
        autoCategoryFromSubDir: autoCategoryFromSubDir === true,
        skipDuplicates: skipDuplicates !== false,
      },
      auth.user,
      getDb()
    );

    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "批量导入失败" },
      { status: 400 }
    );
  }
}
