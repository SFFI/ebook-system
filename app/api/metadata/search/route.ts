import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { searchExternalBookMetadata } from "@/lib/book-metadata";

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const rawSource = (searchParams.get("source") ?? "all").toLowerCase();
  const source =
    rawSource === "weread" || rawSource === "douban" ? rawSource : "all";
  const query = (searchParams.get("q") ?? "").trim();

  if (!query) {
    return NextResponse.json(
      { error: "请输入书名、ISBN 或书籍链接" },
      { status: 400 }
    );
  }
  if (query.length > 200) {
    return NextResponse.json(
      { error: "检索关键词过长" },
      { status: 400 }
    );
  }

  try {
    const result = await searchExternalBookMetadata(source, query);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "拉取书籍元数据失败" },
      { status: 502 }
    );
  }
}
