import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { setBookVisibilityAndAccess } from "@/lib/books";
import { getDb } from "@/lib/db";
import {
  BOOK_VISIBILITIES,
  type BookVisibility,
} from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

export async function PUT(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }
  const bookId = Number(rawId);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { visibility: rawVis, userIds } = body as {
    visibility?: unknown;
    userIds?: unknown;
  };

  const visibility = String(rawVis ?? "").toUpperCase() as BookVisibility;
  if (!BOOK_VISIBILITIES.includes(visibility)) {
    return NextResponse.json({ error: "无效的可见性策略" }, { status: 400 });
  }

  const ids = Array.isArray(userIds)
    ? userIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
    : [];

  try {
    const result = setBookVisibilityAndAccess(bookId, visibility, ids, getDb());
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "更新书籍权限失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}
