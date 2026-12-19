import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { createReadingNote, listNotesForUser } from "@/lib/reading";
import {
  NOTE_COLORS,
  NOTE_TYPES,
  type NoteColor,
  type NoteType,
  type ReadingLocation,
} from "@/lib/types";

export async function GET(request: Request) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(request.url);
  const bookIdParam = searchParams.get("bookId");
  const typeParam = searchParams.get("type");
  const parsedBookId =
    bookIdParam && /^\d+$/.test(bookIdParam) && Number(bookIdParam) > 0
      ? Number(bookIdParam)
      : undefined;

  const notes = listNotesForUser(
    auth.user,
    {
      bookId: parsedBookId,
      type:
        typeParam && NOTE_TYPES.includes(typeParam as NoteType)
          ? (typeParam as NoteType)
          : undefined,
    },
    getDb()
  );

  return NextResponse.json({ notes });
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

  const { bookId: rawBookId, type, location, selectedText, content, color } =
    (body ?? {}) as {
      bookId?: unknown;
      type?: unknown;
      location?: unknown;
      selectedText?: unknown;
      content?: unknown;
      color?: unknown;
    };

  const bookId = Number(rawBookId);
  if (!Number.isInteger(bookId) || bookId <= 0) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  if (typeof content !== "string" || !content.trim()) {
    return NextResponse.json({ error: "笔记或书签内容不能为空" }, { status: 400 });
  }

  try {
    const result = createReadingNote(
      auth.user,
      {
        bookId,
        type:
          typeof type === "string" && NOTE_TYPES.includes(type as NoteType)
            ? (type as NoteType)
            : "NOTE",
        location:
          location && typeof location === "object"
            ? (location as ReadingLocation)
            : {},
        selectedText: typeof selectedText === "string" ? selectedText : null,
        content,
        color:
          typeof color === "string" && NOTE_COLORS.includes(color as NoteColor)
            ? (color as NoteColor)
            : "YELLOW",
      },
      getDb()
    );

    if (result.status === "not_found") {
      return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
    }
    if (result.status === "forbidden") {
      return NextResponse.json(
        { error: "您暂无权限为此书添加笔记" },
        { status: 403 }
      );
    }

    return NextResponse.json({ note: result.note }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "保存笔记失败" },
      { status: 400 }
    );
  }
}
