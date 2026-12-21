import React from "react";
import Link from "next/link";
import { ArrowLeft, FolderX, Lock, LogIn } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { SeriesDetailClient } from "@/components/client/SeriesDetailClient";
import { toPublicUser } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { getSeriesById, listSeriesForUser } from "@/lib/series";
import { getPageUser } from "@/lib/session";

interface SeriesDetailPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}

export default async function SeriesDetailPage({
  params,
  searchParams,
}: SeriesDetailPageProps) {
  const { id: rawId } = await params;
  const { q } = await searchParams;
  const user = await getPageUser();
  const isAuthenticated = user !== null;
  const publicUser = user ? toPublicUser(user) : null;
  const actor = user ?? PUBLIC_READER_ACTOR;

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

  const userSeriesMeta = listSeriesForUser(actor).find((s) => s.id === seriesId);
  const { books: volumes } = listBooksForUser(actor, {
    seriesId,
    sort: "seriesOrder",
  });

  if (!isAuthenticated && volumes.length === 0) {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={publicUser} />
        <main className="mx-auto max-w-2xl px-4 py-16">
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
              <Lock className="h-7 w-7" />
            </div>
            <h1 className="font-serif text-2xl font-bold text-slate-900">
              请先登录后查看该丛书
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              该丛书下暂无公开卷册，请登录具备权限的账号后查看与阅读。
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link
                href={`/login?next=${encodeURIComponent(`/series/${rawId}`)}`}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <LogIn className="h-4 w-4" />
                <span>前往登录</span>
              </Link>
              <Link
                href="/series"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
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

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <SeriesDetailClient
          series={{
            ...series,
            accessibleBookCount: userSeriesMeta?.bookCount ?? volumes.length,
            totalBookCount: userSeriesMeta?.totalBookCount ?? volumes.length,
          }}
          initialVolumes={volumes}
          initialQuery={q?.trim() || ""}
          isAuthenticated={isAuthenticated}
        />
      </main>
    </div>
  );
}
