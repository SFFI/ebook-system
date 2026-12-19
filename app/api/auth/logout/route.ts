import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  deleteSession,
  parseSessionTokenFromCookieHeader,
} from "@/lib/auth";

export async function POST(request: Request) {
  let token = parseSessionTokenFromCookieHeader(request.headers.get("cookie"));

  if (!token) {
    try {
      const cookieStore = await cookies();
      token = cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
    } catch {
      // Outside Next.js request scope
    }
  }

  if (token) {
    deleteSession(token);
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  });

  return response;
}
