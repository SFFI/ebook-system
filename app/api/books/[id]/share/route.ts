import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getBookByPublicId, getOrCreateBookShareToken } from "@/lib/books";
import { getDb } from "@/lib/db";
import { canUserAccessBookById } from "@/lib/permissions";
import type { BookRecord } from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

function resolveBook(rawId: string, db: ReturnType<typeof getDb>) {
  const byUuid = getBookByPublicId(rawId, db);
  if (byUuid) return byUuid;
  if (/^\d+$/.test(rawId)) {
    const id = Number(rawId);
    if (Number.isInteger(id) && id > 0) {
      return (
        (db
          .prepare("SELECT * FROM books WHERE id = ?")
          .get(id) as unknown as BookRecord | undefined) ?? null
      );
    }
  }
  return null;
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const db = getDb();
  const book = resolveBook(rawId, db);
  if (!book) {
    return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
  }
  if (!canUserAccessBookById(auth.user, book.id, db).allowed) {
    return NextResponse.json({ error: "您暂无权限分享此书" }, { status: 403 });
  }

  if (book.visibility === "PUBLIC") {
    return NextResponse.json({
      isPublic: true,
      token: null,
      sharePath: `/read/${book.public_id}`,
    });
  }

  const token = getOrCreateBookShareToken(book.id, db, false);
  return NextResponse.json({
    isPublic: false,
    token,
    sharePath: `/read/${book.public_id}?share=${encodeURIComponent(token)}`,
  });
}

export async function POST(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const db = getDb();
  const book = resolveBook(rawId, db);
  if (!book) {
    return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
  }
  if (!canUserAccessBookById(auth.user, book.id, db).allowed) {
    return NextResponse.json({ error: "您暂无权限分享此书" }, { status: 403 });
  }

  if (book.visibility === "PUBLIC") {
    return NextResponse.json({
      isPublic: true,
      token: null,
      sharePath: `/read/${book.public_id}`,
    });
  }

  const token = getOrCreateBookShareToken(book.id, db, true);
  return NextResponse.json({
    isPublic: false,
    token,
    sharePath: `/read/${book.public_id}?share=${encodeURIComponent(token)}`,
  });
}
