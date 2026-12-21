import { NextResponse } from "next/server";
import { getApiUserOptional } from "@/lib/auth";
import { getBookFileForUserByPublicId } from "@/lib/books";
import { getDb } from "@/lib/db";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const user = await getApiUserOptional(request);
  const actor = user ?? PUBLIC_READER_ACTOR;

  const { id: rawId } = await context.params;

  const result = getBookFileForUserByPublicId(actor, rawId, getDb());
  if (result.status === "not_found") {
    return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return NextResponse.json(
      { error: user ? "您暂无权限访问此书源文件" : "请先登录后访问此书" },
      { status: user ? 403 : 401 }
    );
  }
  if (result.status === "missing_file") {
    return NextResponse.json({ error: "源文件已丢失" }, { status: 404 });
  }

  const totalLength = result.buffer.length;
  const encodedFilename = encodeURIComponent(result.filename);
  const rangeHeader = request.headers.get("range");

  if (rangeHeader && rangeHeader.startsWith("bytes=")) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), totalLength - 1) : totalLength - 1;
      if (start <= end && start >= 0 && start < totalLength) {
        const chunk = new Uint8Array(result.buffer.subarray(start, end + 1));
        return new Response(chunk, {
          status: 206,
          headers: {
            "Content-Type": result.mimeType,
            "Content-Range": `bytes ${start}-${end}/${totalLength}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(chunk.length),
            "Content-Disposition": `inline; filename*=UTF-8''${encodedFilename}`,
            "Cache-Control": "private, no-store",
          },
        });
      }
    }
  }

  return new Response(new Uint8Array(result.buffer), {
    status: 200,
    headers: {
      "Content-Type": result.mimeType,
      "Accept-Ranges": "bytes",
      "Content-Length": String(totalLength),
      "Content-Disposition": `inline; filename*=UTF-8''${encodedFilename}`,
      "Cache-Control": "private, no-store",
    },
  });
}
