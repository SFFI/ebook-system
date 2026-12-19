import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUserFromRequest } from "@/lib/auth";
import { listCategoriesForUser } from "@/lib/categories";
import { getDb } from "@/lib/db";
import { CategoriesManagerClient } from "@/components/admin/CategoriesManagerClient";

export const dynamic = "force-dynamic";

export default async function AdminCategoriesPage() {
  const user = await getCurrentUserFromRequest();
  if (!user) {
    redirect("/login?next=/admin");
  }
  if (user.role !== "ADMIN") {
    redirect("/");
  }

  const { flat, tree } = listCategoriesForUser(user, getDb());
  return <CategoriesManagerClient initialFlat={flat} initialTree={tree} />;
}
