import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listProgressForUser, upsertReadingProgress } from "@/lib/reading";
import type { ReadingLocation } from "@/lib/types";

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const items = listProgressForUser(auth.user, getDb());
  return NextResponse.json({ items });
}

export async function POST(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { bookId: rawBookId, progressPercent: rawPct, location } = (body ?? {}) as {
    bookId?: unknown;
    progressPercent?: unknown;
    location?: unknown;
  };

  const bookId = Number(rawBookId);
  if (!Number.isInteger(bookId) || bookId <= 0) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  const progressPercent = Number(rawPct ?? 0);
  if (!Number.isFinite(progressPercent)) {
    return NextResponse.json({ error: "无效的阅读进度" }, { status: 400 });
  }

  const safeLocation: ReadingLocation =
    location && typeof location === "object"
      ? (location as ReadingLocation)
      : {};

  const result = upsertReadingProgress(
    auth.user,
    bookId,
    progressPercent,
    safeLocation,
    getDb()
  );

  if (result.status === "not_found") {
    return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return NextResponse.json(
      { error: "您暂无权限记录此书进度" },
      { status: 403 }
    );
  }

  return NextResponse.json({ progress: result.progress });
}
