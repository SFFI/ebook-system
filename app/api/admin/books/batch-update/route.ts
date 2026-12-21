import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { batchUpdateBooks, type BatchUpdateBooksPatch } from "@/lib/books";
import { getDb } from "@/lib/db";
import {
  BOOK_READ_STATUSES,
  BOOK_VISIBILITIES,
  type BookReadStatus,
  type BookVisibility,
} from "@/lib/types";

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

  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.bookIds) || raw.bookIds.length === 0) {
    return NextResponse.json(
      { error: "请至少选择一本需要批量编辑的书籍" },
      { status: 400 }
    );
  }
  if (raw.bookIds.length > 500) {
    return NextResponse.json(
      { error: "单次最多批量编辑 500 本书籍" },
      { status: 400 }
    );
  }

  const bookIds = raw.bookIds
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);

  const patch: BatchUpdateBooksPatch = {};

  if (raw.author !== undefined) {
    patch.author = typeof raw.author === "string" ? raw.author : "";
  }

  if (raw.publisher !== undefined) {
    patch.publisher =
      raw.publisher === null
        ? null
        : typeof raw.publisher === "string"
          ? raw.publisher
          : null;
  }

  if (raw.publishDate !== undefined) {
    patch.publishDate =
      raw.publishDate === null
        ? null
        : typeof raw.publishDate === "string"
          ? raw.publishDate
          : null;
  }

  if (raw.rating !== undefined) {
    patch.rating =
      raw.rating === null || raw.rating === "" ? null : Number(raw.rating);
  }

  if (raw.categoryId !== undefined) {
    patch.categoryId =
      raw.categoryId === null || raw.categoryId === ""
        ? null
        : Number(raw.categoryId);
  }

  if (raw.series !== undefined && raw.series && typeof raw.series === "object") {
    const s = raw.series as Record<string, unknown>;
    patch.series = {
      seriesId:
        s.seriesId === null || s.seriesId === ""
          ? null
          : Number(s.seriesId),
      startOrder:
        s.startOrder === undefined || s.startOrder === null || s.startOrder === ""
          ? null
          : Number(s.startOrder),
      keepExistingOrder: s.keepExistingOrder === true,
    };
  }

  if (raw.readStatus !== undefined) {
    const status = String(raw.readStatus) as BookReadStatus;
    if (!BOOK_READ_STATUSES.includes(status)) {
      return NextResponse.json({ error: "无效的阅读状态" }, { status: 400 });
    }
    patch.readStatus = status;
  }

  if (raw.tags !== undefined && raw.tags && typeof raw.tags === "object") {
    const t = raw.tags as Record<string, unknown>;
    const mode = String(t.mode ?? "append");
    if (mode !== "append" && mode !== "replace" && mode !== "clear") {
      return NextResponse.json({ error: "无效的标签操作模式" }, { status: 400 });
    }
    let values: string[] = [];
    if (Array.isArray(t.values)) {
      values = t.values.filter((v): v is string => typeof v === "string");
    } else if (typeof t.values === "string") {
      values = t.values
        .split(/[,，、;；]+/)
        .map((v) => v.trim())
        .filter(Boolean);
    }
    patch.tags = {
      mode,
      values,
    };
  }

  if (raw.visibility !== undefined) {
    const vis = String(raw.visibility).toUpperCase() as BookVisibility;
    if (!BOOK_VISIBILITIES.includes(vis)) {
      return NextResponse.json({ error: "无效的可见性策略" }, { status: 400 });
    }
    patch.visibility = vis;
    patch.allowedUserIds = Array.isArray(raw.allowedUserIds)
      ? raw.allowedUserIds
          .map((u) => Number(u))
          .filter((u) => Number.isInteger(u) && u > 0)
      : [];
  }

  try {
    const updatedCount = batchUpdateBooks(bookIds, patch, getDb());
    return NextResponse.json({ updatedCount });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "批量编辑失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}
