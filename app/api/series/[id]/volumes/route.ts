import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { addBooksToSeriesInOrder } from "@/lib/series";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) {
    return NextResponse.json({ error: "无效的丛书 ID" }, { status: 400 });
  }
  const seriesId = Number(rawId);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const rawItems = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return NextResponse.json(
      { error: "请至少选择一本要加入丛书的书籍" },
      { status: 400 }
    );
  }
  if (rawItems.length > 500) {
    return NextResponse.json(
      { error: "单次最多编排 500 本卷册" },
      { status: 400 }
    );
  }

  const items = rawItems.map((entry) => {
    const rec = (entry ?? {}) as { bookId?: unknown; seriesOrder?: unknown };
    return {
      bookId: Number(rec.bookId),
      seriesOrder: Number(rec.seriesOrder),
    };
  });

  try {
    const updatedCount = addBooksToSeriesInOrder(seriesId, items, getDb());
    return NextResponse.json({ updatedCount });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "批量更新丛书卷册失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}
