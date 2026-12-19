import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE_NAME, getUserBySessionToken } from "@/lib/auth";
import type { UserRecord } from "@/lib/types";

export async function getPageUser(): Promise<UserRecord | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
  if (!token) {
    return null;
  }
  return getUserBySessionToken(token);
}

export async function requirePageUser(nextPath = "/"): Promise<UserRecord> {
  const user = await getPageUser();
  if (!user || user.status !== "ACTIVE") {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  return user;
}
