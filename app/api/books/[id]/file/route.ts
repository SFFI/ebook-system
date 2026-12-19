import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth";
import { getBookFileForUser } from "@/lib/books";
import { getDb } from "@/lib/db";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireApiUser(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: rawId } = await context.params;
  if (!/^\d+$/.test(rawId)) {
    return NextResponse.json({ error: "无效的书籍 ID" }, { status: 400 });
  }

  const result = getBookFileForUser(auth.user, Number(rawId), getDb());
  if (result.status === "not_found") {
    return NextResponse.json({ error: "书籍不存在" }, { status: 404 });
  }
  if (result.status === "forbidden") {
    return NextResponse.json(
      { error: "您暂无权限访问此书源文件" },
      { status: 403 }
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
