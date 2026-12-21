import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { reviewBookPublicRequest } from "@/lib/books";
import { getDb } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== "object") {
      return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const action = body.action;
  if (action !== "approve" && action !== "reject") {
    return NextResponse.json(
      { error: "审核操作必须为 approve 或 reject" },
      { status: 400 }
    );
  }

  const note =
    body.note === null || body.note === undefined
      ? null
      : typeof body.note === "string"
        ? body.note
        : null;

  try {
    const book = reviewBookPublicRequest(
      auth.user,
      id,
      action,
      note,
      getDb()
    );
    return NextResponse.json({ book });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "审核操作失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}
