import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUserFromRequest, toPublicUser } from "@/lib/auth";
import { AdminShell } from "@/components/admin/AdminShell";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUserFromRequest();
  if (!user) {
    redirect("/login?next=/admin");
  }
  if (user.role !== "ADMIN") {
    redirect("/");
  }

  return <AdminShell user={toPublicUser(user)}>{children}</AdminShell>;
}
