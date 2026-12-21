import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { fetchAndStoreRemoteCover } from "@/lib/book-metadata";

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const coverUrl =
    body && typeof body === "object" && typeof (body as { coverUrl?: unknown }).coverUrl === "string"
      ? (body as { coverUrl: string }).coverUrl.trim()
      : "";

  if (!coverUrl) {
    return NextResponse.json({ error: "请提供有效的封面链接" }, { status: 400 });
  }

  try {
    const savedCoverUrl = await fetchAndStoreRemoteCover(coverUrl);
    return NextResponse.json({ coverUrl: savedCoverUrl });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "拉取远程封面失败" },
      { status: 400 }
    );
  }
}
