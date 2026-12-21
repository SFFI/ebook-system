import { NextResponse } from "next/server";
import { getApiUserOptional, requireApiAdmin } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { getDb } from "@/lib/db";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { getSeriesById, updateSeries, deleteSeries } from "@/lib/series";
import {
  deleteCoverFile,
  saveCoverBuffer,
  validateRasterCoverFile,
} from "@/lib/storage";

type RouteContext = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(request: Request, context: RouteContext) {
  const user = await getApiUserOptional(request);
  const actor = user ?? PUBLIC_READER_ACTOR;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的丛书 ID" }, { status: 400 });
  }

  const db = getDb();
  const series = getSeriesById(id, db);
  if (!series) {
    return NextResponse.json({ error: "丛书不存在" }, { status: 404 });
  }

  const { books: volumes } = listBooksForUser(
    actor,
    { seriesId: id, sort: "seriesOrder" },
    db
  );

  if (!user && volumes.length === 0) {
    return NextResponse.json(
      { error: "请先登录后查看该丛书" },
      { status: 401 }
    );
  }

  return NextResponse.json({ series, volumes });
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的丛书 ID" }, { status: 400 });
  }

  const contentType = request.headers.get("content-type") || "";
  let uploadedCoverPath: string | undefined;
  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const titleRaw = formData.get("title");
      const slugRaw = formData.get("slug");
      const descRaw = formData.get("description");
      const pubRaw = formData.get("publisher");
      const removeCover = formData.get("removeCover") === "true";

      const cover = formData.get("cover");
      if (cover instanceof File && cover.size > 0) {
        const check = validateRasterCoverFile(cover.name, cover.type);
        if (!check.valid) {
          return NextResponse.json({ error: check.error }, { status: 400 });
        }
        const buffer = Buffer.from(await cover.arrayBuffer());
        uploadedCoverPath = saveCoverBuffer(buffer, check.ext);
      }

      const series = updateSeries(
        id,
        {
          title: typeof titleRaw === "string" ? titleRaw : undefined,
          slug: typeof slugRaw === "string" ? slugRaw : undefined,
          description: typeof descRaw === "string" ? descRaw : undefined,
          publisher: typeof pubRaw === "string" ? pubRaw : undefined,
          coverPath: uploadedCoverPath,
          removeCover,
        },
        getDb()
      );
      return NextResponse.json({ series });
    }

    const body = (await request.json()) as {
      title?: unknown;
      slug?: unknown;
      description?: unknown;
      publisher?: unknown;
      removeCover?: unknown;
    };

    const series = updateSeries(
      id,
      {
        title: typeof body.title === "string" ? body.title : undefined,
        slug: typeof body.slug === "string" ? body.slug : undefined,
        description:
          body.description === undefined
            ? undefined
            : typeof body.description === "string"
              ? body.description
              : null,
        publisher:
          body.publisher === undefined
            ? undefined
            : typeof body.publisher === "string"
              ? body.publisher
              : null,
        removeCover: body.removeCover === true,
      },
      getDb()
    );
    return NextResponse.json({ series });
  } catch (err) {
    if (uploadedCoverPath) deleteCoverFile(uploadedCoverPath);
    const msg = err instanceof Error ? err.message : "更新丛书失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  const id = parseId(rawId);
  if (id === null) {
    return NextResponse.json({ error: "无效的丛书 ID" }, { status: 400 });
  }

  try {
    deleteSeries(id, getDb());
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "删除丛书失败";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("不存在") ? 404 : 400 }
    );
  }
}
