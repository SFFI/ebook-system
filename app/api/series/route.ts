import { NextResponse } from "next/server";
import { getApiUserOptional, requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { createSeries, listSeriesForUser } from "@/lib/series";
import { deleteCoverFile, saveCoverBuffer, validateRasterCoverFile } from "@/lib/storage";

export async function GET(request: Request) {
  const user = (await getApiUserOptional(request)) ?? PUBLIC_READER_ACTOR;

  const seriesList = listSeriesForUser(user, getDb());
  return NextResponse.json({ series: seriesList });
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const contentType = request.headers.get("content-type") || "";
  let title = "";
  let slug: string | undefined;
  let description: string | null = null;
  let publisher: string | null = null;
  let coverPath: string | null = null;

  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      title = String(formData.get("title") ?? "").trim();
      const rawSlug = formData.get("slug");
      slug = typeof rawSlug === "string" && rawSlug.trim() ? rawSlug.trim() : undefined;
      const rawDesc = formData.get("description");
      description = typeof rawDesc === "string" ? rawDesc : null;
      const rawPub = formData.get("publisher");
      publisher = typeof rawPub === "string" ? rawPub : null;

      const cover = formData.get("cover");
      if (cover instanceof File && cover.size > 0) {
        const check = validateRasterCoverFile(cover.name, cover.type);
        if (!check.valid) {
          return NextResponse.json({ error: check.error }, { status: 400 });
        }
        const buffer = Buffer.from(await cover.arrayBuffer());
        coverPath = saveCoverBuffer(buffer, check.ext);
      }
    } else {
      const body = (await request.json()) as {
        title?: unknown;
        slug?: unknown;
        description?: unknown;
        publisher?: unknown;
      };
      title = typeof body.title === "string" ? body.title.trim() : "";
      slug = typeof body.slug === "string" && body.slug.trim() ? body.slug.trim() : undefined;
      description = typeof body.description === "string" ? body.description : null;
      publisher = typeof body.publisher === "string" ? body.publisher : null;
    }

    const series = createSeries(
      { title, slug, description, publisher, coverPath },
      getDb()
    );
    return NextResponse.json({ series }, { status: 201 });
  } catch (err) {
    if (coverPath) deleteCoverFile(coverPath);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "创建丛书失败" },
      { status: 400 }
    );
  }
}
