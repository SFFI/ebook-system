import { NextResponse } from "next/server";
import { getApiUserOptional } from "@/lib/auth";
import { getBookReaderPayloadByPublicId } from "@/lib/books";
import { getDb } from "@/lib/db";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const user = await getApiUserOptional(request);
  const actor = user ?? PUBLIC_READER_ACTOR;

  const { id: rawId } = await context.params;

  try {
    const payload = await getBookReaderPayloadByPublicId(
      actor,
      rawId,
      getDb()
    );
    if (payload.status === "not_found") {
      return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
    }
    if (payload.status === "forbidden") {
      return NextResponse.json(
        { error: user ? "您暂无权限阅读此书" : "请先登录后阅读此书" },
        { status: user ? 403 : 401 }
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
