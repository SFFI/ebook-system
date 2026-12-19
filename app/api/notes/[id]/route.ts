import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { deleteReadingNote, updateReadingNote } from "@/lib/reading";
import {
  NOTE_COLORS,
  NOTE_TYPES,
  type NoteColor,
  type NoteType,
  type ReadingLocation,
} from "@/lib/types";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的笔记 ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { type, content, color, selectedText, location } = (body ?? {}) as {
    type?: unknown;
    content?: unknown;
    color?: unknown;
    selectedText?: unknown;
    location?: unknown;
  };

  try {
    const result = updateReadingNote(
      auth.user,
      id,
      {
        type:
          typeof type === "string" && NOTE_TYPES.includes(type as NoteType)
            ? (type as NoteType)
            : undefined,
        content: typeof content === "string" ? content : undefined,
        color:
          typeof color === "string" && NOTE_COLORS.includes(color as NoteColor)
            ? (color as NoteColor)
            : undefined,
        selectedText:
          selectedText === undefined
            ? undefined
            : typeof selectedText === "string"
              ? selectedText
              : null,
        location:
          location && typeof location === "object"
            ? (location as ReadingLocation)
            : undefined,
      },
      getDb()
    );

    if (result.status === "forbidden") {
      return NextResponse.json(
        { error: "您暂无权限编辑此笔记" },
        { status: 403 }
      );
    }
    if (result.status === "not_found") {
      return NextResponse.json({ error: "笔记不存在" }, { status: 404 });
    }

    return NextResponse.json({ note: result.note });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "更新笔记失败" },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的笔记 ID" }, { status: 400 });
  }

  const deleted = deleteReadingNote(auth.user, id, getDb());
  if (!deleted) {
    return NextResponse.json({ error: "笔记不存在" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
