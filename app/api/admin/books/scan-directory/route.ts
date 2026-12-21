import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { scanLocalDirectory } from "@/lib/import-scanner";
import {
  getServerScanDirectory,
  setServerScanDirectory,
  validateServerScanDirectory,
} from "@/lib/settings";

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: Record<string, unknown> = {};
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === "object") {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    // allow empty JSON body to scan saved default directory
  }

  const { dirPath, recursive, saveAsDefault } = body;
  const db = getDb();

  let targetDir: string;
  try {
    const rawDir =
      typeof dirPath === "string" && dirPath.trim()
        ? dirPath
        : getServerScanDirectory(db);
    targetDir = validateServerScanDirectory(rawDir);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "请输入需要扫描的服务器目录路径",
      },
      { status: 400 }
    );
  }

  try {
    const result = await scanLocalDirectory(
      targetDir,
      { recursive: recursive !== false },
      db
    );
    if (saveAsDefault === true) {
      setServerScanDirectory(targetDir, db);
    }
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "目录扫描失败" },
      { status: 400 }
    );
  }
}
