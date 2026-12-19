import { NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_DAYS,
  createSession,
  toPublicUser,
  verifyPassword,
} from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { UserRecord } from "@/lib/types";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请输入用户名和密码" }, { status: 400 });
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请输入用户名和密码" }, { status: 400 });
  }

  const { username: rawUsername, password: rawPassword } = body as {
    username?: unknown;
    password?: unknown;
  };

  if (
    typeof rawUsername !== "string" ||
    typeof rawPassword !== "string" ||
    !rawUsername.trim() ||
    !rawPassword
  ) {
    return NextResponse.json({ error: "请输入用户名和密码" }, { status: 400 });
  }

  const username = rawUsername.trim();
  const db = getDb();
  const user = db
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(username) as UserRecord | undefined;

  if (!user) {
    return NextResponse.json({ error: "用户名或密码错误" }, { status: 401 });
  }

  if (user.status !== "ACTIVE") {
    return NextResponse.json({ error: "账号已被禁用" }, { status: 403 });
  }

  if (!verifyPassword(rawPassword, user.password_hash)) {
    return NextResponse.json({ error: "用户名或密码错误" }, { status: 401 });
  }

  const { token, expiresAt } = createSession(user.id, db);
  const response = NextResponse.json({ user: toPublicUser(user) });

  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_DAYS * 24 * 60 * 60,
    expires: new Date(expiresAt),
  });

  return response;
}
