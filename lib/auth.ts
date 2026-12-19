import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getDb, nowIso } from "./db";
import type { PublicUser, UserRecord } from "./types";

export const SESSION_COOKIE_NAME = "ebook_session";
export const SESSION_TTL_DAYS = 7;

const SCRYPT_SALT_BYTES = 16;
const SCRYPT_KEY_BYTES = 64;
const HEX_REGEX = /^[0-9a-f]+$/i;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_BYTES);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (typeof storedHash !== "string" || !storedHash) {
    return false;
  }
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, saltHex, hashHex] = parts;
  if (
    !saltHex ||
    !hashHex ||
    saltHex.length % 2 !== 0 ||
    hashHex.length % 2 !== 0 ||
    !HEX_REGEX.test(saltHex) ||
    !HEX_REGEX.test(hashHex)
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(hashHex, "hex");
    if (salt.length !== SCRYPT_SALT_BYTES || expected.length !== SCRYPT_KEY_BYTES) {
      return false;
    }
    const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_BYTES);
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.display_name,
    email: user.email,
    role: user.role,
    status: user.status,
    createdAt: user.created_at,
    updatedAt: user.updated_at,
  };
}

export function createSession(
  userId: number,
  db?: DatabaseSync
): { token: string; expiresAt: string } {
  const conn = db ?? getDb();
  const token = crypto.randomBytes(32).toString("hex");
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(
    now.getTime() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000
  ).toISOString();

  conn
    .prepare(
      "INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)"
    )
    .run(token, userId, expiresAt, createdAt);

  return { token, expiresAt };
}

export function deleteSession(token: string, db?: DatabaseSync): void {
  if (!token) {
    return;
  }
  const conn = db ?? getDb();
  conn.prepare("DELETE FROM sessions WHERE id = ?").run(token);
}

export function deleteUserSessions(userId: number, db?: DatabaseSync): void {
  const conn = db ?? getDb();
  conn.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function getUserBySessionToken(
  token: string,
  db?: DatabaseSync
): UserRecord | null {
  if (!token) {
    return null;
  }
  const conn = db ?? getDb();
  const now = nowIso();

  const row = conn
    .prepare(
      `SELECT
        s.expires_at AS session_expires_at,
        u.id,
        u.username,
        u.display_name,
        u.email,
        u.password_hash,
        u.role,
        u.status,
        u.created_at,
        u.updated_at
      FROM sessions s
      INNER JOIN users u ON u.id = s.user_id
      WHERE s.id = ?`
    )
    .get(token) as (UserRecord & { session_expires_at: string }) | undefined;

  if (!row) {
    return null;
  }

  if (row.session_expires_at <= now) {
    conn.prepare("DELETE FROM sessions WHERE id = ?").run(token);
    return null;
  }

  if (row.status !== "ACTIVE") {
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    password_hash: row.password_hash,
    role: row.role,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function parseSessionTokenFromCookieHeader(
  cookieHeader: string | null | undefined
): string | null {
  if (!cookieHeader) {
    return null;
  }
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    if (name !== SESSION_COOKIE_NAME) {
      continue;
    }
    const rawValue = part.slice(eqIdx + 1).trim();
    if (!rawValue) {
      return null;
    }
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}

export async function getCurrentUserFromRequest(
  req?: Request
): Promise<UserRecord | null> {
  let token = parseSessionTokenFromCookieHeader(req?.headers.get("cookie"));

  if (!token) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
    } catch {
      // Called outside Next.js request scope (e.g. unit test)
    }
  }

  if (!token) {
    return null;
  }

  return getUserBySessionToken(token);
}

export async function requireApiUser(
  req?: Request
): Promise<{ user: UserRecord } | { errorResponse: Response }> {
  const user = await getCurrentUserFromRequest(req);
  if (!user || user.status !== "ACTIVE") {
    return {
      errorResponse: NextResponse.json({ error: "请先登录" }, { status: 401 }),
    };
  }
  return { user };
}

export async function requireApiAdmin(
  req?: Request
): Promise<{ user: UserRecord } | { errorResponse: Response }> {
  const auth = await requireApiUser(req);
  if ("errorResponse" in auth) {
    return auth;
  }
  if (auth.user.role !== "ADMIN") {
    return {
      errorResponse: NextResponse.json(
        { error: "需要管理员权限" },
        { status: 403 }
      ),
    };
  }
  return { user: auth.user };
}
