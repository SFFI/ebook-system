"use client";

import React from "react";
import Link from "next/link";
import {
  BookOpen,
  Calendar,
  Layers,
  Star,
  User,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { formatDate, formatRating } from "@/lib/format";
import type { BookFormat, BookItem } from "@/lib/types";

export interface SeriesCatalogCardProps {
  seriesId: number;
  seriesTitle: string;
  seriesCoverUrl: string | null;
  seriesPublisher: string | null;
  volumes: BookItem[];
  totalAccessibleCount: number;
  searchQuery?: string;
  isAuthenticated?: boolean;
}

const FORMAT_BADGE_STYLES: Record<BookFormat, string> = {
  EPUB: "bg-indigo-600/90 text-white",
  TXT: "bg-slate-700/90 text-white",
  PDF: "bg-rose-600/90 text-white",
  MD: "bg-emerald-600/90 text-white",
  MOBI: "bg-amber-600/90 text-white",
  AZW3: "bg-purple-600/90 text-white",
};

export function SeriesCatalogCard({
  seriesId,
  seriesTitle,
  seriesCoverUrl,
  seriesPublisher,
  volumes,
  totalAccessibleCount,
  searchQuery,
  isAuthenticated = true,
}: SeriesCatalogCardProps) {
  const seriesHref = searchQuery?.trim()
    ? `/series/${seriesId}?q=${encodeURIComponent(searchQuery.trim())}`
    : `/series/${seriesId}`;

  const orderedVolumes = [...volumes].sort(
    (a, b) => (a.seriesOrder ?? 9999) - (b.seriesOrder ?? 9999) || a.id - b.id
  );
  const firstVolume = orderedVolumes[0];

  // Prefer explicit series cover, fall back to first volume cover
  const displayCoverUrl = seriesCoverUrl || firstVolume?.coverUrl || null;
  const coverSeed = seriesCoverUrl
    ? `series-${seriesId}`
    : (firstVolume?.id ?? `series-${seriesId}`);

  // Distinct authors
  const authors = Array.from(
    new Set(orderedVolumes.map((v) => v.author.trim()).filter(Boolean))
  );
  const authorLabel =
    authors.length === 0
      ? "未知作者"
      : authors.length <= 2
        ? authors.join("、")
        : `${authors[0]} 等${authors.length}位作者`;

  // Distinct formats
  const formats = Array.from(new Set(orderedVolumes.map((v) => v.format)));

  // Publisher
  const publishers = Array.from(
    new Set(
      [
        seriesPublisher?.trim(),
        ...orderedVolumes.map((v) => v.publisher?.trim()),
      ].filter((x): x is string => Boolean(x))
    )
  );
  const publisherLabel = publishers[0] || null;

  // Publish date range
  const sortedDates = orderedVolumes
    .map((v) => v.publishDate?.trim())
    .filter((d): d is string => Boolean(d))
    .sort();
  const dateLabel =
    sortedDates.length === 0
      ? "—"
      : sortedDates.length === 1 ||
          sortedDates[0] === sortedDates[sortedDates.length - 1]
        ? formatDate(sortedDates[0])
        : `${formatDate(sortedDates[0])} ~ ${formatDate(sortedDates[sortedDates.length - 1])}`;

  // Top rating
  const ratings = orderedVolumes
    .map((v) => v.rating)
    .filter((r): r is number => r !== null && r !== undefined);
  const topRating = ratings.length > 0 ? Math.max(...ratings) : null;

  // Reading progress across matched volumes
  const startedCount = orderedVolumes.filter(
    (v) => (v.progressPercent ?? 0) > 0
  ).length;
  const avgProgress =
    orderedVolumes.length > 0
      ? Math.round(
          orderedVolumes.reduce((acc, v) => acc + (v.progressPercent ?? 0), 0) /
            orderedVolumes.length
        )
      : 0;

  const cleanTitle = seriesTitle.replace(/^《+|》+$/g, "");
  const formattedTitle = `《${cleanTitle}》`;

  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-indigo-100 bg-white shadow-sm transition-all hover:-translate-y-0.5 hover:border-indigo-300 hover:shadow-md">
      <Link
        href={seriesHref}
        className="relative block overflow-hidden bg-slate-100 p-3 pb-0"
      >
        <CoverArt
          title={formattedTitle}
          author={authorLabel}
          coverUrl={displayCoverUrl}
          seed={coverSeed}
          className="aspect-[3/4] w-full"
        />

        {/* Top-left series badge */}
        <span className="absolute left-5 top-5 inline-flex items-center gap-1 rounded-md bg-indigo-600/95 px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm">
          <Layers className="h-3 w-3" />
          <span>丛书 · {totalAccessibleCount}卷</span>
        </span>

        {/* Top-right rating badge */}
        {topRating !== null && (
          <span className="absolute right-5 top-5 inline-flex items-center gap-0.5 rounded-md bg-amber-500/95 px-1.5 py-0.5 text-[11px] font-bold text-white shadow-sm">
            <Star className="h-3 w-3 fill-current" />
            <span>{formatRating(topRating)}</span>
          </span>
        )}

        {/* Format pills */}
        <div className="absolute bottom-2 right-5 flex flex-wrap justify-end gap-1">
          {formats.map((fmt) => (
            <span
              key={fmt}
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold shadow-sm ${
                FORMAT_BADGE_STYLES[fmt]
              }`}
            >
              {fmt}
            </span>
          ))}
        </div>
      </Link>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex-1">
          <Link
            href={seriesHref}
            className="line-clamp-2 font-serif text-base font-bold text-slate-900 transition-colors group-hover:text-indigo-700"
          >
            {formattedTitle}
          </Link>

          <p className="mt-1 flex items-center gap-1 text-xs text-slate-600">
            <User className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="truncate">{authorLabel}</span>
          </p>

          <div className="mt-2.5 space-y-1 text-xs text-slate-500">
            <div className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="truncate">{dateLabel}</span>
            </div>
            <div className="truncate">
              出版社：{publisherLabel || "—"}
            </div>
          </div>

          {/* Volumes preview */}
          <div className="mt-2.5 rounded-lg border border-slate-100 bg-slate-50/90 px-2.5 py-2 text-[11px] text-slate-600">
            <div className="space-y-0.5">
              {orderedVolumes.slice(0, 3).map((vol, idx) => (
                <div key={vol.id} className="truncate">
                  <span className="font-semibold text-indigo-700">
                    第{vol.seriesOrder ?? idx + 1}卷
                  </span>{" "}
                  {vol.title}
                </div>
              ))}
              {orderedVolumes.length > 3 && (
                <div className="text-slate-400">
                  等共 {totalAccessibleCount} 卷，点击选择具体卷册阅读
                </div>
              )}
            </div>
          </div>
        </div>

        {isAuthenticated && startedCount > 0 && (
          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
              <span>已开始阅读 {startedCount} 卷</span>
              <span className="font-medium text-indigo-600">{avgProgress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all"
                style={{ width: `${avgProgress}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-4 border-t border-slate-100 pt-3">
          <Link
            href={seriesHref}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>选择卷册阅读（{totalAccessibleCount}卷）</span>
          </Link>
        </div>
      </div>
    </article>
  );
}
