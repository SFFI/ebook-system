import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUserFromRequest } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { getDb } from "@/lib/db";
import { listSeriesForUser } from "@/lib/series";
import { SeriesManagerClient } from "@/components/admin/SeriesManagerClient";

export const dynamic = "force-dynamic";

export default async function AdminSeriesPage() {
  const user = await getCurrentUserFromRequest();
  if (!user) {
    redirect("/login?next=/admin");
  }
  if (user.role !== "ADMIN") {
    redirect("/");
  }

  const db = getDb();
  const seriesList = listSeriesForUser(user, db);
  const { books } = listBooksForUser(user, {}, db);

  return (
    <SeriesManagerClient
      initialSeries={seriesList}
      initialBooks={books}
    />
  );
}
