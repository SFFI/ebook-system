import { NextResponse } from "next/server";
import { getCurrentUserFromRequest, toPublicUser } from "@/lib/auth";

export async function GET(request: Request) {
  const user = await getCurrentUserFromRequest(request);
  if (!user || user.status !== "ACTIVE") {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }

  return NextResponse.json({ user: toPublicUser(user) });
}
