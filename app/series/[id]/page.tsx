import React from "react";
import Link from "next/link";
import { ArrowLeft, FolderX } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { SeriesDetailClient } from "@/components/client/SeriesDetailClient";
import { toPublicUser } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { getSeriesById, listSeriesForUser } from "@/lib/series";
import { requirePageUser } from "@/lib/session";

interface SeriesDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function SeriesDetailPage({ params }: SeriesDetailPageProps) {
  const { id: rawId } = await params;
  const user = await requirePageUser(`/series/${rawId}`);
  const publicUser = toPublicUser(user);

  const seriesId = /^\d+$/.test(rawId) ? Number(rawId) : null;
  const series = seriesId !== null ? getSeriesById(seriesId) : null;

  if (!series || seriesId === null) {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={publicUser} />
        <main className="mx-auto max-w-2xl px-4 py-16">
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <FolderX className="h-7 w-7" />
            </div>
            <h1 className="font-serif text-2xl font-bold text-slate-900">
              丛书不存在
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              您访问的丛书可能已被删除或链接有误。
            </p>
            <div className="mt-6 flex justify-center">
              <Link
                href="/series"
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>返回丛书专区</span>
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const userSeriesMeta = listSeriesForUser(user).find((s) => s.id === seriesId);
  const { books: volumes } = listBooksForUser(user, {
    seriesId,
    sort: "seriesOrder",
  });

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <SeriesDetailClient
          series={{
            ...series,
            accessibleBookCount: userSeriesMeta?.bookCount ?? volumes.length,
          }}
          initialVolumes={volumes}
        />
      </main>
    </div>
  );
}
