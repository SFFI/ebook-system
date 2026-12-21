import type { DatabaseSync } from "node:sqlite";
import { getDb, nowIso } from "./db";

export const DEFAULT_SERVER_SCAN_DIR = "/library/localStore";
const SETTING_SERVER_SCAN_DIR_KEY = "server_scan_directory";

export function validateServerScanDirectory(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) {
    throw new Error("目录路径长度需在 1 到 512 个字符之间");
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error("目录路径包含非法控制字符");
  }
  const segments = trimmed.split(/[\\/]+/);
  if (segments.includes("..")) {
    throw new Error("目录路径不允许包含上级目录跳转（..）");
  }
  return trimmed;
}

export function getServerScanDirectory(db?: DatabaseSync): string {
  const conn = db ?? getDb();
  const row = conn
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(SETTING_SERVER_SCAN_DIR_KEY) as { value: string } | undefined;
  const stored = row?.value?.trim();
  return stored || DEFAULT_SERVER_SCAN_DIR;
}

export function setServerScanDirectory(
  raw: string,
  db?: DatabaseSync
): string {
  const normalized = validateServerScanDirectory(raw);
  const conn = db ?? getDb();
  const ts = nowIso();
  conn
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`
    )
    .run(SETTING_SERVER_SCAN_DIR_KEY, normalized, ts);
  return normalized;
}
