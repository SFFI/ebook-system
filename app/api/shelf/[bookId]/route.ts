import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { removeFromShelf, updateShelfStatus } from "@/lib/reading";
import { SHELF_STATUSES, type ShelfStatus } from "@/lib/types";

type RouteContext = { params: Promise<{ bookId: string }> };

function parseBookId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { bookId: rawId } = await context.params;
  const bookId = parseBookId(rawId);
  if (bookId === null) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const rawStatus = (body as { status?: unknown } | null)?.status;
  const status = String(rawStatus ?? "") as ShelfStatus;
  if (!SHELF_STATUSES.includes(status)) {
    return NextResponse.json({ error: "无效的书架状态" }, { status: 400 });
  }

  try {
    const result = updateShelfStatus(auth.user, bookId, status, getDb());
    if (result.status === "forbidden") {
      return NextResponse.json(
        { error: "您暂无权限操作此书架条目" },
        { status: 403 }
      );
    }
    if (result.status === "not_found") {
      return NextResponse.json({ error: "该书不在当前书架中" }, { status: 404 });
    }
    return NextResponse.json({ item: result.item });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "更新书架状态失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { bookId: rawId } = await context.params;
  const bookId = parseBookId(rawId);
  if (bookId === null) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  const result = removeFromShelf(auth.user, bookId, getDb());
  if (result === "forbidden") {
    return NextResponse.json(
      { error: "您暂无权限操作此书架条目" },
      { status: 403 }
    );
  }
  if (result === "not_found") {
    return NextResponse.json({ error: "该书不在当前书架中" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
