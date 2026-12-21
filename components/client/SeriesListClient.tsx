"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowRight, Building2, CheckCircle2, FolderTree, Search } from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import type { SeriesSummary } from "@/lib/series";

export interface SeriesListCardItem extends SeriesSummary {
  progress: {
    totalVolumes: number;
    startedVolumes: number;
    finishedVolumes: number;
  };
}

interface SeriesListClientProps {
  items: SeriesListCardItem[];
  isAuthenticated?: boolean;
}

export function SeriesListClient({
  items,
  isAuthenticated = true,
}: SeriesListClientProps) {
  const [keyword, setKeyword] = useState("");

  const q = keyword.trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          (item.publisher ?? "").toLowerCase().includes(q) ||
          (item.description ?? "").toLowerCase().includes(q)
      )
    : items;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">丛书专区</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            按卷序浏览系列丛书，直观查看您在各套丛书中的阅读进度与已读卷数
          </p>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索丛书名称或出版社..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <FolderTree className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 font-serif text-lg font-bold text-slate-800">
            暂无匹配的丛书
          </p>
          <p className="mt-1 text-sm text-slate-500">
            请尝试更换关键词，或前往书库浏览独立作品。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {filtered.map((series) => {
            const total = series.progress.totalVolumes;
            const finished = series.progress.finishedVolumes;
            const started = series.progress.startedVolumes;
            const percent =
              total > 0 ? Math.round(((finished + started * 0.5) / total) * 100) : 0;
            const displayPercent = Math.min(100, Math.max(0, percent));

            return (
              <Link
                key={series.id}
                href={`/series/${series.id}`}
                className="group flex flex-col gap-5 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md sm:flex-row"
              >
                <div className="w-28 shrink-0 self-start">
                  <CoverArt
                    title={series.title}
                    author={series.publisher ?? undefined}
                    coverUrl={series.coverUrl}
                    seed={`series-${series.id}`}
                    className="aspect-[3/4] w-full rounded-xl"
                  />
                </div>

                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 font-medium text-indigo-700">
                      可阅读 {series.bookCount} 卷
                      {series.totalBookCount !== series.bookCount
                        ? ` / 全套 ${series.totalBookCount} 卷`
                        : ""}
                    </span>
                    {series.progress.finishedVolumes > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        已读完 {series.progress.finishedVolumes} 卷
                      </span>
                    )}
                  </div>

                  <h2 className="mt-2 font-serif text-xl font-bold text-slate-900 group-hover:text-indigo-700">
                    {series.title}
                  </h2>

                  {series.publisher && (
                    <p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-500">
                      <Building2 className="h-3.5 w-3.5 text-slate-400" />
                      <span>{series.publisher}</span>
                    </p>
                  )}

                  <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-slate-600">
                    {series.description || "暂无丛书简介"}
                  </p>

                  {/* Series Reading Progress */}
                  {isAuthenticated ? (
                    <div className="mt-auto pt-4">
                      <div className="mb-1 flex items-center justify-between text-xs">
                        <span className="text-slate-500">
                          个人阅读进度（已读 {finished} / 在阅 {started} / 共 {total} 卷）
                        </span>
                        <span className="font-semibold text-indigo-600">
                          {displayPercent}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-indigo-600 transition-all"
                          style={{ width: `${displayPercent}%` }}
                        />
                      </div>

                      <div className="mt-3 flex items-center justify-end text-xs font-medium text-indigo-600 group-hover:translate-x-0.5 transition-transform">
                        <span>查看卷册目录</span>
                        <ArrowRight className="ml-1 h-3.5 w-3.5" />
                      </div>
                    </div>
                  ) : (
                    <div className="mt-auto pt-4">
                      <div className="flex items-center justify-end text-xs font-medium text-indigo-600 group-hover:translate-x-0.5 transition-transform">
                        <span>查看卷册目录</span>
                        <ArrowRight className="ml-1 h-3.5 w-3.5" />
                      </div>
                    </div>
                  )}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
