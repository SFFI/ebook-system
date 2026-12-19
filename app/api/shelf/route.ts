import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listShelfForUser, upsertShelfItem } from "@/lib/reading";
import { SHELF_STATUSES, type ShelfStatus } from "@/lib/types";

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const statusParam = searchParams.get("status");
  const status =
    statusParam && SHELF_STATUSES.includes(statusParam as ShelfStatus)
      ? (statusParam as ShelfStatus)
      : undefined;

  const items = listShelfForUser(auth.user, status, getDb());
  return NextResponse.json({ items });
}

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { bookId: rawBookId, status: rawStatus } = (body ?? {}) as {
    bookId?: unknown;
    status?: unknown;
  };
  const bookId = Number(rawBookId);
  if (!Number.isInteger(bookId) || bookId <= 0) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  const status: ShelfStatus =
    rawStatus && SHELF_STATUSES.includes(rawStatus as ShelfStatus)
      ? (rawStatus as ShelfStatus)
      : "WANT_TO_READ";

  try {
    const result = upsertShelfItem(auth.user, bookId, status, getDb());
    if (result.status === "not_found") {
      return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
    }
    if (result.status === "forbidden") {
      return NextResponse.json(
        { error: "您暂无权限将此书加入书架" },
        { status: 403 }
      );
    }
    return NextResponse.json({ item: result.item }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "加入书架失败" },
      { status: 400 }
    );
  }
}
