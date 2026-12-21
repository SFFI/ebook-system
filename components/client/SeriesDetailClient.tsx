"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  Building2,
  Check,
  Layers,
  Plus,
  Search,
  Star,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { formatDate, formatRating } from "@/lib/format";
import type { SeriesSummary } from "@/lib/series";
import type { BookItem, ShelfStatus } from "@/lib/types";

interface SeriesDetailClientProps {
  series: SeriesSummary & { accessibleBookCount: number };
  initialVolumes: BookItem[];
  initialQuery?: string;
  isAuthenticated?: boolean;
}

export function SeriesDetailClient({
  series,
  initialVolumes,
  initialQuery = "",
  isAuthenticated = true,
}: SeriesDetailClientProps) {
  const [volumes, setVolumes] = useState<BookItem[]>(initialVolumes);
  const [busyBookId, setBusyBookId] = useState<number | null>(null);
  const [volumeQuery, setVolumeQuery] = useState(initialQuery);

  const totalVisible = volumes.length;
  const finishedCount = volumes.filter(
    (v) => v.shelfStatus === "FINISHED" || (v.progressPercent ?? 0) >= 98
  ).length;
  const avgProgress =
    totalVisible > 0
      ? Math.round(
          volumes.reduce((sum, v) => sum + (v.progressPercent ?? 0), 0) /
            totalVisible
        )
      : 0;

  const continueVolume = useMemo(() => {
    const sorted = [...volumes].sort(
      (a, b) => (a.seriesOrder ?? 9999) - (b.seriesOrder ?? 9999) || a.id - b.id
    );
    const inProgress = sorted.find(
      (v) => (v.progressPercent ?? 0) > 0 && (v.progressPercent ?? 0) < 98
    );
    return inProgress ?? sorted[0] ?? null;
  }, [volumes]);

  const filteredVolumes = useMemo(() => {
    const q = volumeQuery.trim().toLowerCase();
    if (!q) return volumes;
    const volDigits = q.replace(/^第/, "").replace(/卷$/, "").trim();
    return volumes.filter((vol, idx) => {
      const volNum = vol.seriesOrder ?? idx + 1;
      return (
        vol.title.toLowerCase().includes(q) ||
        vol.author.toLowerCase().includes(q) ||
        (vol.publisher ?? "").toLowerCase().includes(q) ||
        String(volNum) === volDigits ||
        `第${volNum}卷`.includes(q)
      );
    });
  }, [volumes, volumeQuery]);

  async function handleAddShelf(bookId: number) {
    setBusyBookId(bookId);
    try {
      const res = await fetch("/api/shelf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookId, status: "WANT_TO_READ" }),
      });
      if (res.ok) {
        const data = (await res.json()) as { item?: { status?: ShelfStatus } };
        setVolumes((prev) =>
          prev.map((v) =>
            v.id === bookId
              ? {
                  ...v,
                  isOnShelf: true,
                  shelfStatus: data.item?.status ?? "WANT_TO_READ",
                }
              : v
          )
        );
      }
    } finally {
      setBusyBookId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link
          href="/books"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>返回书库</span>
        </Link>
        <span className="text-slate-300">|</span>
        <Link
          href="/series"
          className="text-sm font-medium text-slate-500 hover:text-slate-800"
        >
          丛书专区
        </Link>
      </div>

      {/* Series Header */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col gap-6 sm:flex-row">
          <div className="w-36 shrink-0 self-start sm:w-40">
            <CoverArt
              title={series.title}
              author={series.publisher ?? undefined}
              coverUrl={series.coverUrl}
              seed={`series-${series.id}`}
              className="aspect-[3/4] w-full rounded-xl shadow-md"
            />
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-medium text-indigo-700">
                <Layers className="h-3.5 w-3.5" />
                可阅读 {series.accessibleBookCount} 卷
                {series.totalBookCount !== series.accessibleBookCount
                  ? `（全套 ${series.totalBookCount} 卷）`
                  : ""}
              </span>
              {series.publisher && (
                <span className="inline-flex items-center gap-1 text-slate-500">
                  <Building2 className="h-3.5 w-3.5 text-slate-400" />
                  {series.publisher}
                </span>
              )}
            </div>

            <h1 className="mt-2.5 font-serif text-2xl font-bold text-slate-900 sm:text-3xl">
              {series.title}
            </h1>

            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              {series.description || "暂无丛书简介"}
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-4">
              {isAuthenticated && (
                <div className="w-full max-w-md rounded-xl border border-slate-100 bg-slate-50 p-3.5">
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-600">
                      全套阅读进度（已读完 {finishedCount} / {totalVisible} 卷）
                    </span>
                    <span className="font-bold text-indigo-600">{avgProgress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all"
                      style={{ width: `${avgProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {continueVolume && (
                <Link
                  href={`/read/${continueVolume.publicId}`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-indigo-700"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  <span>
                    {isAuthenticated && (continueVolume.progressPercent ?? 0) > 0
                      ? `继续阅读 第${continueVolume.seriesOrder ?? 1}卷 (${Math.round(continueVolume.progressPercent ?? 0)}%)`
                      : `从第${continueVolume.seriesOrder ?? 1}卷开始阅读`}
                  </span>
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Ordered Volume List */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-serif text-lg font-bold text-slate-900">
            丛书卷册目录（共 {volumes.length} 卷，点击任意卷册即可阅读）
          </h2>

          {volumes.length > 3 && (
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={volumeQuery}
                onChange={(e) => setVolumeQuery(e.target.value)}
                placeholder="筛选卷号、书名或作者..."
                aria-label="搜索丛书卷册"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
            </div>
          )}
        </div>

        {volumes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-12 text-center text-sm text-slate-500">
            您当前账号暂无该丛书下可阅读的卷册，请联系管理员申请授权。
          </div>
        ) : filteredVolumes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-6 py-10 text-center text-sm text-slate-500">
            没有匹配「{volumeQuery}」的卷册，请尝试更换关键词。
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredVolumes.map((vol) => {
              const idx = volumes.indexOf(vol);
              const volNum = vol.seriesOrder ?? idx + 1;
              const prog = Math.round(vol.progressPercent ?? 0);
              const isBusy = busyBookId === vol.id;

              return (
                <div
                  key={vol.id}
                  className="flex flex-col gap-4 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-4">
                    <div className="w-16 shrink-0">
                      <Link href={`/books/${vol.publicId}`}>
                        <CoverArt
                          title={vol.title}
                          author={vol.author}
                          coverUrl={vol.coverUrl}
                          seed={vol.id}
                          className="aspect-[3/4] w-full"
                        />
                      </Link>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-700">
                          第{volNum}卷
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                          {vol.format}
                        </span>
                        {vol.rating !== null && vol.rating !== undefined && (
                          <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-amber-600">
                            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                            {formatRating(vol.rating)}
                          </span>
                        )}
                      </div>

                      <Link
                        href={`/books/${vol.publicId}`}
                        className="mt-1 block font-serif text-base font-bold text-slate-900 hover:text-indigo-700"
                      >
                        {vol.title}
                      </Link>

                      <p className="mt-0.5 text-xs text-slate-500">
                        {vol.author}
                        {vol.publisher ? ` · ${vol.publisher}` : ""}
                        {vol.publishDate
                          ? ` · ${formatDate(vol.publishDate)}`
                          : ""}
                      </p>

                      {vol.summary && (
                        <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">
                          {vol.summary}
                        </p>
                      )}

                      {isAuthenticated && prog > 0 && (
                        <div className="mt-2 flex max-w-xs items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full bg-indigo-600"
                              style={{ width: `${prog}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-medium text-indigo-600">
                            {prog}%
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 pl-20 sm:pl-0">
                    <Link
                      href={`/read/${vol.publicId}`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>
                        {isAuthenticated && prog > 0 ? "继续阅读" : "阅读"}
                      </span>
                    </Link>

                    {isAuthenticated &&
                      (vol.isOnShelf ? (
                        <Link
                          href="/shelf"
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>已在书架</span>
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleAddShelf(vol.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-60"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{isBusy ? "加入中" : "加入书架"}</span>
                        </button>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
