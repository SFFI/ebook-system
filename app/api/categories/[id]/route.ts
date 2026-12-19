import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { deleteCategory, updateCategory } from "@/lib/categories";
import { getDb } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的分类 ID" }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { name, slug, parentId, sortOrder, description } = body as {
    name?: unknown;
    slug?: unknown;
    parentId?: unknown;
    sortOrder?: unknown;
    description?: unknown;
  };

  try {
    const category = updateCategory(
      id,
      {
        name: typeof name === "string" ? name : undefined,
        slug: typeof slug === "string" ? slug : undefined,
        parentId:
          parentId === undefined
            ? undefined
            : parentId === null || parentId === ""
              ? null
              : Number(parentId),
        sortOrder:
          sortOrder !== undefined && sortOrder !== ""
            ? Number(sortOrder)
            : undefined,
        description:
          description === undefined
            ? undefined
            : typeof description === "string"
              ? description
              : null,
      },
      getDb()
    );
    return NextResponse.json({ category });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "更新分类失败";
    const status = msg.includes("不存在") ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的分类 ID" }, { status: 400 });
  }

  try {
    deleteCategory(id, getDb());
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "删除分类失败";
    const status = msg.includes("不存在") ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
