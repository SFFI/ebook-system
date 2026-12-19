import { NextResponse } from "next/server";
import { hashPassword, requireApiAdmin, toPublicUser } from "@/lib/auth";
import { getDb, nowIso } from "@/lib/db";
import type { UserRecord, UserRole, UserStatus } from "@/lib/types";

const USERNAME_REGEX = /^[a-zA-Z0-9_.-]{3,32}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ROLES: readonly UserRole[] = ["ADMIN", "USER"];
const VALID_STATUSES: readonly UserStatus[] = ["ACTIVE", "DISABLED"];

interface AdminUserRow extends UserRecord {
  granted_restricted_count: number;
  shelf_count: number;
}

export async function GET(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) {
    return auth.errorResponse;
  }

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT
        u.id,
        u.username,
        u.display_name,
        u.email,
        u.password_hash,
        u.role,
        u.status,
        u.created_at,
        u.updated_at,
        (
          SELECT COUNT(*)
          FROM book_user_access a
          INNER JOIN books b ON b.id = a.book_id
          WHERE a.user_id = u.id AND b.visibility = 'RESTRICTED'
        ) AS granted_restricted_count,
        (
          SELECT COUNT(*)
          FROM shelf_items s
          WHERE s.user_id = u.id
        ) AS shelf_count
      FROM users u
      ORDER BY u.id ASC`
    )
    .all() as unknown as AdminUserRow[];

  const users = rows.map((row) => ({
    ...toPublicUser(row),
    grantedRestrictedCount: Number(row.granted_restricted_count ?? 0),
    shelfCount: Number(row.shelf_count ?? 0),
  }));

  return NextResponse.json({ users });
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) {
    return auth.errorResponse;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请求体格式错误" }, { status: 400 });
  }

  const {
    username: rawUsername,
    displayName: rawDisplayName,
    email: rawEmail,
    password: rawPassword,
    role: rawRole,
    status: rawStatus,
  } = body as {
    username?: unknown;
    displayName?: unknown;
    email?: unknown;
    password?: unknown;
    role?: unknown;
    status?: unknown;
  };

  if (typeof rawUsername !== "string" || !USERNAME_REGEX.test(rawUsername.trim())) {
    return NextResponse.json(
      { error: "用户名需为 3-32 位字母、数字、下划线、点或短横线" },
      { status: 400 }
    );
  }
  const username = rawUsername.trim();

  if (
    typeof rawDisplayName !== "string" ||
    !rawDisplayName.trim() ||
    rawDisplayName.trim().length > 64
  ) {
    return NextResponse.json(
      { error: "显示名称需为 1-64 个字符" },
      { status: 400 }
    );
  }
  const displayName = rawDisplayName.trim();

  if (typeof rawPassword !== "string" || rawPassword.length < 6) {
    return NextResponse.json(
      { error: "密码长度至少为 6 位" },
      { status: 400 }
    );
  }

  let email: string | null = null;
  if (rawEmail !== undefined && rawEmail !== null && rawEmail !== "") {
    if (typeof rawEmail !== "string" || !EMAIL_REGEX.test(rawEmail.trim())) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    }
    email = rawEmail.trim();
  }

  const role: UserRole = rawRole === undefined ? "USER" : (rawRole as UserRole);
  if (!VALID_ROLES.includes(role)) {
    return NextResponse.json({ error: "无效的用户角色" }, { status: 400 });
  }

  const status: UserStatus =
    rawStatus === undefined ? "ACTIVE" : (rawStatus as UserStatus);
  if (!VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: "无效的用户状态" }, { status: 400 });
  }

  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM users WHERE username = ?")
    .get(username) as { id: number } | undefined;

  if (existing) {
    return NextResponse.json({ error: "用户名已存在" }, { status: 409 });
  }

  const ts = nowIso();
  const passwordHash = hashPassword(rawPassword);

  try {
    const result = db
      .prepare(
        `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(username, displayName, email, passwordHash, role, status, ts, ts);

    const created = db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(Number(result.lastInsertRowid)) as unknown as UserRecord;

    return NextResponse.json({ user: toPublicUser(created) }, { status: 201 });
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed/i.test(err.message)) {
      return NextResponse.json({ error: "用户名已存在" }, { status: 409 });
    }
    throw err;
  }
}
