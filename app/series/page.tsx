import React from "react";
import { Navbar } from "@/components/Navbar";
import { SeriesListClient } from "@/components/client/SeriesListClient";
import { toPublicUser } from "@/lib/auth";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { getSeriesReadingSummary } from "@/lib/reading";
import { listSeriesForUser } from "@/lib/series";
import { getPageUser } from "@/lib/session";

export default async function SeriesPage() {
  const user = await getPageUser();
  const isAuthenticated = user !== null;
  const publicUser = user ? toPublicUser(user) : null;
  const actor = user ?? PUBLIC_READER_ACTOR;

  const seriesList = listSeriesForUser(actor);
  const items = seriesList.map((s) => {
    const summary = isAuthenticated
      ? getSeriesReadingSummary(user, s.id)
      : {
          totalVolumes: s.bookCount,
          startedVolumes: 0,
          finishedVolumes: 0,
        };
    return {
      ...s,
      progress: summary,
    };
  });

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <SeriesListClient items={items} isAuthenticated={isAuthenticated} />
      </main>
    </div>
  );
}
