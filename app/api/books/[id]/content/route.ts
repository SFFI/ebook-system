import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getBookReaderPayload } from "@/lib/books";
import { getDb } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  try {
    const payload = await getBookReaderPayload(
      auth.user,
      Number(rawId),
      getDb()
    );
    if (payload.status === "not_found") {
      return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
    }
    if (payload.status === "forbidden") {
      return NextResponse.json(
        { error: "您暂无权限阅读此书" },
        { status: 403 }
      );
    }

    return NextResponse.json({
      book: payload.book,
      content: payload.content,
      fileUrl: payload.fileUrl,
      progress: payload.progress,
      notes: payload.notes,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "解析电子书内容失败" },
      { status: 500 }
    );
  }
}
