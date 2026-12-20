import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { scanLocalDirectory } from "@/lib/import-scanner";

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const { dirPath, recursive } = (body ?? {}) as {
    dirPath?: unknown;
    recursive?: unknown;
  };

  if (typeof dirPath !== "string" || !dirPath.trim()) {
    return NextResponse.json(
      { error: "请输入需要扫描的服务器目录路径" },
      { status: 400 }
    );
  }

  try {
    const result = await scanLocalDirectory(
      dirPath,
      { recursive: recursive !== false },
      getDb()
    );
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "目录扫描失败" },
      { status: 400 }
    );
  }
}
