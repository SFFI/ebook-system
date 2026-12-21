import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getServerScanDirectory, setServerScanDirectory } from "@/lib/settings";

export async function GET(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  return NextResponse.json({
    serverScanDirectory: getServerScanDirectory(getDb()),
  });
}

export async function PATCH(request: Request) {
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

  const { serverScanDirectory } = body as { serverScanDirectory?: unknown };
  if (typeof serverScanDirectory !== "string") {
    return NextResponse.json(
      { error: "请提供有效的服务器扫描目录路径" },
      { status: 400 }
    );
  }

  try {
    const saved = setServerScanDirectory(serverScanDirectory, getDb());
    return NextResponse.json({ serverScanDirectory: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "保存默认目录失败" },
      { status: 400 }
    );
  }
}
