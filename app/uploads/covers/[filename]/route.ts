import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { getMimeType } from "@/lib/storage";

type RouteContext = { params: Promise<{ filename: string }> };

const SAFE_COVER_FILENAME = /^[a-zA-Z0-9._-]+\.(png|jpe?g|webp|gif)$/i;

export async function GET(_request: Request, context: RouteContext) {
  const { filename } = await context.params;

  if (
    !filename ||
    filename !== path.basename(filename) ||
    !SAFE_COVER_FILENAME.test(filename)
  ) {
    return NextResponse.json({ error: "无效的封面文件名" }, { status: 400 });
  }

  const fullPath = path.resolve(process.cwd(), "public", "uploads", "covers", filename);
  if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
    return NextResponse.json({ error: "封面不存在" }, { status: 404 });
  }

  const ext = path.extname(filename).replace(".", "").toLowerCase();
  const mimeType = ext === "jpg" ? "image/jpeg" : getMimeType(ext);
  const buffer = fs.readFileSync(fullPath);

  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(buffer.length),
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
