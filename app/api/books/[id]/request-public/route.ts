import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import {
  cancelBookPublicRequest,
  getBookByPublicId,
  requestBookPublic,
} from "@/lib/books";
import { getDb } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

function parseNumericId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const db = getDb();
  const bookId = getBookByPublicId(rawId, db)?.id ?? parseNumericId(rawId);
  if (bookId === null) {
    return NextResponse.json({ error: "无效的书籍标识" }, { status: 400 });
  }

  let action: "request" | "cancel" = "request";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (body?.action === "cancel") {
      action = "cancel";
    }
  } catch {
    // default to "request"
  }

  try {
    const book =
      action === "cancel"
        ? cancelBookPublicRequest(auth.user, bookId, db)
        : requestBookPublic(auth.user, bookId, db);
    return NextResponse.json({ book });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "操作失败";
    const status = msg.includes("不存在")
      ? 404
      : msg.includes("暂无权限") || msg.includes("只能撤回")
        ? 403
        : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
