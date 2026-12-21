import { NextResponse } from "next/server";
import {
  AuthValidationError,
  SESSION_COOKIE_NAME,
  SESSION_TTL_DAYS,
  createSession,
  registerUser,
  toPublicUser,
} from "@/lib/auth";
import { getDb } from "@/lib/db";

export async function POST(request: Request) {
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
    confirmPassword: rawConfirmPassword,
  } = body as {
    username?: unknown;
    displayName?: unknown;
    email?: unknown;
    password?: unknown;
    confirmPassword?: unknown;
  };

  if (typeof rawUsername !== "string" || !rawUsername.trim()) {
    return NextResponse.json({ error: "请输入用户名" }, { status: 400 });
  }
  if (typeof rawDisplayName !== "string" || !rawDisplayName.trim()) {
    return NextResponse.json({ error: "请输入显示名称" }, { status: 400 });
  }
  if (typeof rawPassword !== "string" || !rawPassword) {
    return NextResponse.json({ error: "请输入密码" }, { status: 400 });
  }

  try {
    const db = getDb();
    const user = registerUser(
      {
        username: rawUsername,
        displayName: rawDisplayName,
        email:
          rawEmail === undefined || rawEmail === null || rawEmail === ""
            ? null
            : typeof rawEmail === "string"
              ? rawEmail
              : "@@invalid@@",
        password: rawPassword,
        confirmPassword:
          rawConfirmPassword === undefined
            ? undefined
            : typeof rawConfirmPassword === "string"
              ? rawConfirmPassword
              : "",
      },
      db
    );

    const { token, expiresAt } = createSession(user.id, db);
    const response = NextResponse.json(
      { user: toPublicUser(user) },
      { status: 201 }
    );

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_TTL_DAYS * 24 * 60 * 60,
      expires: new Date(expiresAt),
    });

    return response;
  } catch (err) {
    if (err instanceof AuthValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: "注册失败，请稍后重试" }, { status: 500 });
  }
}
