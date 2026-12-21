import { NextResponse } from "next/server";
import { getApiUserOptional, requireApiAdmin } from "@/lib/auth";
import { createCategory, listCategoriesForUser } from "@/lib/categories";
import { getDb } from "@/lib/db";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";

export async function GET(request: Request) {
  const user = (await getApiUserOptional(request)) ?? PUBLIC_READER_ACTOR;

  const data = listCategoriesForUser(user, getDb());
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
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

  const { name, slug, parentId, sortOrder, description } = body as {
    name?: unknown;
    slug?: unknown;
    parentId?: unknown;
    sortOrder?: unknown;
    description?: unknown;
  };

  if (typeof name !== "string" || !name.trim()) {
    return NextResponse.json({ error: "分类名称不能为空" }, { status: 400 });
  }

  try {
    const category = createCategory(
      {
        name,
        slug: typeof slug === "string" ? slug : undefined,
        parentId:
          parentId === null || parentId === undefined || parentId === ""
            ? null
            : Number(parentId),
        sortOrder: typeof sortOrder === "number" ? sortOrder : Number(sortOrder ?? 0),
        description: typeof description === "string" ? description : null,
      },
      getDb()
    );
    return NextResponse.json({ category }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "创建分类失败" },
      { status: 400 }
    );
  }
}
