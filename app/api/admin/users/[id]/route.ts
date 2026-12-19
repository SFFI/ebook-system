import { NextResponse } from "next/server";
import {
  deleteUserSessions,
  hashPassword,
  requireApiAdmin,
  toPublicUser,
} from "@/lib/auth";
import { getDb, nowIso, withTransaction } from "@/lib/db";
import type { UserRecord, UserRole, UserStatus } from "@/lib/types";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const VALID_ROLES: readonly UserRole[] = ["ADMIN", "USER"];
const VALID_STATUSES: readonly UserStatus[] = ["ACTIVE", "DISABLED"];

type RouteContext = {
  params: Promise<{ id: string }>;
};

function parseUserId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export async function GET(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) {
    return auth.errorResponse;
  }

  const { id: rawId } = await context.params;
  const userId = parseUserId(rawId);
  if (userId === null) {
    return NextResponse.json({ error: "无效的用户 ID" }, { status: 400 });
  }

  const db = getDb();
  const user = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(userId) as UserRecord | undefined;

  if (!user) {
    return NextResponse.json({ error: "用户不存在" }, { status: 404 });
  }

  const accessRows = db
    .prepare(
      "SELECT book_id FROM book_user_access WHERE user_id = ? ORDER BY book_id ASC"
    )
    .all(userId) as { book_id: number }[];

  return NextResponse.json({
    user: toPublicUser(user),
    grantedBookIds: accessRows.map((row) => row.book_id),
  });
}

export async function PATCH(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) {
    return auth.errorResponse;
  }

  const { id: rawId } = await context.params;
  const userId = parseUserId(rawId);
  if (userId === null) {
    return NextResponse.json({ error: "无效的用户 ID" }, { status: 400 });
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

  const db = getDb();
  const targetUser = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(userId) as UserRecord | undefined;

  if (!targetUser) {
    return NextResponse.json({ error: "用户不存在" }, { status: 404 });
  }

  const { displayName, email, role, status, password } = body as {
    displayName?: unknown;
    email?: unknown;
    role?: unknown;
    status?: unknown;
    password?: unknown;
  };

  let nextDisplayName = targetUser.display_name;
  if (displayName !== undefined) {
    if (
      typeof displayName !== "string" ||
      !displayName.trim() ||
      displayName.trim().length > 64
    ) {
      return NextResponse.json(
        { error: "显示名称需为 1-64 个字符" },
        { status: 400 }
      );
    }
    nextDisplayName = displayName.trim();
  }

  let nextEmail = targetUser.email;
  if (email !== undefined) {
    if (email === null || email === "") {
      nextEmail = null;
    } else if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
      return NextResponse.json({ error: "邮箱格式不正确" }, { status: 400 });
    } else {
      nextEmail = email.trim();
    }
  }

  let nextRole: UserRole = targetUser.role;
  if (role !== undefined) {
    if (typeof role !== "string" || !VALID_ROLES.includes(role as UserRole)) {
      return NextResponse.json({ error: "无效的用户角色" }, { status: 400 });
    }
    nextRole = role as UserRole;
  }

  let nextStatus: UserStatus = targetUser.status;
  if (status !== undefined) {
    if (
      typeof status !== "string" ||
      !VALID_STATUSES.includes(status as UserStatus)
    ) {
      return NextResponse.json({ error: "无效的用户状态" }, { status: 400 });
    }
    nextStatus = status as UserStatus;
  }

  let nextPasswordHash = targetUser.password_hash;
  if (password !== undefined) {
    if (typeof password !== "string" || password.length < 6) {
      return NextResponse.json(
        { error: "密码长度至少为 6 位" },
        { status: 400 }
      );
    }
    nextPasswordHash = hashPassword(password);
  }

  if (
    targetUser.id === auth.user.id &&
    (nextStatus === "DISABLED" || nextRole !== "ADMIN")
  ) {
    return NextResponse.json(
      { error: "不能禁用或降级当前登录的管理员账号" },
      { status: 400 }
    );
  }

  if (
    targetUser.role === "ADMIN" &&
    targetUser.status === "ACTIVE" &&
    (nextRole !== "ADMIN" || nextStatus === "DISABLED")
  ) {
    const otherAdmins = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE' AND id != ?"
      )
      .get(targetUser.id) as { cnt: number };
    if (Number(otherAdmins.cnt) === 0) {
      return NextResponse.json(
        { error: "系统至少需要保留一个启用的管理员账号" },
        { status: 400 }
      );
    }
  }

  const updatedAt = nowIso();
  const updated = withTransaction(db, () => {
    db.prepare(
      `UPDATE users
       SET display_name = ?, email = ?, password_hash = ?, role = ?, status = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextDisplayName,
      nextEmail,
      nextPasswordHash,
      nextRole,
      nextStatus,
      updatedAt,
      targetUser.id
    );

    if (nextStatus === "DISABLED") {
      deleteUserSessions(targetUser.id, db);
    }

    return db
      .prepare("SELECT * FROM users WHERE id = ?")
      .get(targetUser.id) as unknown as UserRecord;
  });

  return NextResponse.json({ user: toPublicUser(updated) });
}

export async function DELETE(request: Request, context: RouteContext) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) {
    return auth.errorResponse;
  }

  const { id: rawId } = await context.params;
  const userId = parseUserId(rawId);
  if (userId === null) {
    return NextResponse.json({ error: "无效的用户 ID" }, { status: 400 });
  }

  if (userId === auth.user.id) {
    return NextResponse.json(
      { error: "不能删除当前登录的管理员账号" },
      { status: 400 }
    );
  }

  const db = getDb();
  const targetUser = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(userId) as UserRecord | undefined;

  if (!targetUser) {
    return NextResponse.json({ error: "用户不存在" }, { status: 404 });
  }

  if (targetUser.role === "ADMIN" && targetUser.status === "ACTIVE") {
    const otherAdmins = db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE' AND id != ?"
      )
      .get(targetUser.id) as { cnt: number };
    if (Number(otherAdmins.cnt) === 0) {
      return NextResponse.json(
        { error: "系统至少需要保留一个启用的管理员账号" },
        { status: 400 }
      );
    }
  }

  db.prepare("DELETE FROM users WHERE id = ?").run(targetUser.id);

  return NextResponse.json({ ok: true });
}
