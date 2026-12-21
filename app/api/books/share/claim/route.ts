import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { claimBookShareForUser } from "@/lib/books";
import { getDb } from "@/lib/db";

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { publicId, token } = body as { publicId?: unknown; token?: unknown };
  if (typeof publicId !== "string" || !publicId.trim()) {
    return NextResponse.json({ error: "缺少有效的书籍标识" }, { status: 400 });
  }

  const cleanToken = typeof token === "string" ? token.trim() : "";

  try {
    const result = claimBookShareForUser(
      auth.user,
      publicId,
      cleanToken,
      getDb()
    );
    if (result.status === "not_found") {
      return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
    }
    if (result.status === "invalid_token") {
      return NextResponse.json(
        { error: "分享链接无效或已被重置" },
        { status: 403 }
      );
    }
    return NextResponse.json({
      book: result.book,
      granted: result.granted,
      alreadyAccessible: result.alreadyAccessible,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "激活分享书籍失败" },
      { status: 400 }
    );
  }
}
