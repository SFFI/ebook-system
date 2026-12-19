import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getUserBookAccessMatrix } from "@/lib/reading";
import { setUserBookAccessBatch } from "@/lib/permissions";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const userId = parseId(rawId);
  if (userId === null) {
    return NextResponse.json({ error: "无效的用户 ID" }, { status: 400 });
  }

  const data = getUserBookAccessMatrix(userId, getDb());
  return NextResponse.json(data);
}

export async function PUT(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const userId = parseId(rawId);
  if (userId === null) {
    return NextResponse.json({ error: "无效的用户 ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { grantBookIds, revokeBookIds } = (body ?? {}) as {
    grantBookIds?: unknown;
    revokeBookIds?: unknown;
  };

  const grants = Array.isArray(grantBookIds)
    ? grantBookIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
    : [];
  const revokes = Array.isArray(revokeBookIds)
    ? revokeBookIds.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
    : [];

  const result = setUserBookAccessBatch(userId, grants, revokes, getDb());
  const updated = getUserBookAccessMatrix(userId, getDb());
  return NextResponse.json({
    ...result,
    grantedBookIds: updated.grantedBookIds,
  });
}
