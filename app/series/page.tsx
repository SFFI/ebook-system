import React from "react";
import { Navbar } from "@/components/Navbar";
import { SeriesListClient } from "@/components/client/SeriesListClient";
import { toPublicUser } from "@/lib/auth";
import { getSeriesReadingSummary } from "@/lib/reading";
import { listSeriesForUser } from "@/lib/series";
import { requirePageUser } from "@/lib/session";

export default async function SeriesPage() {
  const user = await requirePageUser("/series");
  const publicUser = toPublicUser(user);

  const seriesList = listSeriesForUser(user);
  const items = seriesList.map((s) => {
    const summary = getSeriesReadingSummary(user, s.id);
    return {
      ...s,
      progress: summary,
    };
  });

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <SeriesListClient items={items} />
      </main>
    </div>
  );
}
