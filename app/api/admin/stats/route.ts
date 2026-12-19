import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getAdminDashboardStats } from "@/lib/reading";

export async function GET(request: Request) {
  const auth = await requireApiAdmin(request);
  if ("errorResponse" in auth) return auth.errorResponse;

  const stats = getAdminDashboardStats(getDb());
  return NextResponse.json(stats);
}
