import { NextResponse } from "next/server";
import { getApiUserOptional } from "@/lib/auth";
import { getBookTxtChapterByPublicId } from "@/lib/books";
import { getDb } from "@/lib/db";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const user = await getApiUserOptional(request);
  const actor = user ?? PUBLIC_READER_ACTOR;

  const { id: rawId } = await context.params;

  const { searchParams } = new URL(request.url);
  const rawIndex = searchParams.get("index") ?? "0";
  if (!/^\d+$/.test(rawIndex)) {
    return NextResponse.json({ error: "无效的章节序号" }, { status: 400 });
  }
  const chapterIndex = Number(rawIndex);

  try {
    const result = getBookTxtChapterByPublicId(
      actor,
      rawId,
      chapterIndex,
      getDb()
    );
    if (result.status === "not_found") {
      return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
    }
    if (result.status === "forbidden") {
      return NextResponse.json(
        { error: user ? "您暂无权限阅读此书" : "请先登录后阅读此书" },
        { status: user ? 403 : 401 }
      );
    }
    if (result.status === "invalid_format") {
      return NextResponse.json(
        { error: "该书籍不支持按章节按需加载" },
        { status: 400 }
      );
    }
    if (result.status === "invalid_index") {
      return NextResponse.json(
        { error: "章节序号超出范围" },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        chapter: result.chapter,
        totalChapters: result.totalChapters,
      },
      {
        headers: {
          "Cache-Control": "private, max-age=300",
        },
      }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "加载章节失败" },
      { status: 500 }
    );
  }
}
