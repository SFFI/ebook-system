"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Calendar,
  Building2,
  Check,
  Layers,
  Plus,
  Star,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { formatDate, formatRating } from "@/lib/format";
import type { BookItem, ShelfStatus } from "@/lib/types";

interface BookCardProps {
  book: BookItem;
  isAuthenticated?: boolean;
  onShelfChange?: (
    bookId: number,
    isOnShelf: boolean,
    status: ShelfStatus | null
  ) => void;
}

const FORMAT_BADGE_STYLES: Record<BookItem["format"], string> = {
  EPUB: "bg-indigo-600/90 text-white",
  TXT: "bg-slate-700/90 text-white",
  PDF: "bg-rose-600/90 text-white",
  MD: "bg-emerald-600/90 text-white",
  MOBI: "bg-amber-600/90 text-white",
  AZW3: "bg-purple-600/90 text-white",
};

export function BookCard({
  book,
  isAuthenticated = true,
  onShelfChange,
}: BookCardProps) {
  const [isOnShelf, setIsOnShelf] = useState(Boolean(book.isOnShelf));
  const [shelfStatus, setShelfStatus] = useState<ShelfStatus | null>(
    book.shelfStatus ?? null
  );
  const [submitting, setSubmitting] = useState(false);

  // Keep local state aligned when parent re-fetches with updated props
  React.useEffect(() => {
    setIsOnShelf(Boolean(book.isOnShelf));
    setShelfStatus(book.shelfStatus ?? null);
  }, [book.isOnShelf, book.shelfStatus]);

  const progress = Math.round(book.progressPercent ?? 0);

  async function handleAddToShelf() {
    if (isOnShelf || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/shelf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookId: book.id, status: "WANT_TO_READ" }),
      });
      if (res.ok) {
        const data = (await res.json()) as { item?: { status?: ShelfStatus } };
        const nextStatus = data.item?.status ?? "WANT_TO_READ";
        setIsOnShelf(true);
        setShelfStatus(nextStatus);
        onShelfChange?.(book.id, true, nextStatus);
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md">
      <div className="relative bg-slate-100/70 p-4 pb-3">
        <Link
          href={`/books/${book.publicId}`}
          className="relative block overflow-hidden rounded-lg"
        >
          <CoverArt
            title={book.title}
            author={book.author}
            coverUrl={book.coverUrl}
            seed={book.id}
            className="aspect-[3/4] w-full transition-transform duration-300 group-hover:scale-[1.02]"
          />
          {book.visibility === "PRIVATE" && (
            <span className="absolute bottom-2 right-2 rounded-md bg-rose-700/95 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-white shadow-sm">
              私有
            </span>
          )}
        </Link>

        <span
          className={`absolute left-6 top-6 rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide shadow-sm ${
            FORMAT_BADGE_STYLES[book.format]
          }`}
        >
          {book.format}
        </span>

        {book.rating !== null && book.rating !== undefined && (
          <span className="absolute right-6 top-6 inline-flex items-center gap-0.5 rounded-md bg-amber-500/95 px-2 py-0.5 text-[11px] font-bold text-white shadow-sm">
            <Star className="h-3 w-3 fill-current" />
            {formatRating(book.rating)}
          </span>
        )}

        {isAuthenticated && progress > 0 && (
          <div className="mt-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>阅读进度</span>
              <span className="text-indigo-600">{progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-indigo-600 transition-all"
                style={{ width: `${Math.min(100, Math.max(2, progress))}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4 pt-3">
        {book.seriesTitle && (
          <Link
            href={`/books/${book.publicId}`}
            className="mb-1.5 inline-flex items-center gap-1 truncate text-xs font-medium text-indigo-600 hover:text-indigo-800"
          >
            <Layers className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {book.seriesTitle}
              {book.seriesOrder ? ` · 第${book.seriesOrder}卷` : ""}
            </span>
          </Link>
        )}

        <Link
          href={`/books/${book.publicId}`}
          className="line-clamp-1 font-serif text-base font-bold text-slate-900 transition-colors group-hover:text-indigo-700"
        >
          {book.title}
        </Link>

        <p className="mt-0.5 line-clamp-1 text-sm text-slate-500">
          {book.author}
        </p>

        <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
          <div className="flex items-center gap-1.5 truncate">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="shrink-0 text-slate-400">出版日期：</span>
            <span className="truncate text-slate-700">
              {formatDate(book.publishDate)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 truncate">
            <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="shrink-0 text-slate-400">出版社：</span>
            <span className="truncate text-slate-700">
              {book.publisher || "—"}
            </span>
          </div>
        </div>

        {book.tags.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1">
            {book.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        <div className="mt-auto flex items-center gap-2 pt-4">
          <Link
            href={`/read/${book.publicId}`}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>{isAuthenticated && progress > 0 ? "继续阅读" : "阅读"}</span>
          </Link>

          {isAuthenticated &&
            (isOnShelf ? (
              <Link
                href="/shelf"
                title={shelfStatus ? `已在书架（${shelfStatus}）` : "已在书架，前往书架管理"}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100"
              >
                <Check className="h-3.5 w-3.5" />
                <span>已在书架</span>
              </Link>
            ) : (
              <button
                type="button"
                onClick={handleAddToShelf}
                disabled={submitting}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-60"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{submitting ? "加入中" : "加入书架"}</span>
              </button>
            ))}
        </div>
      </div>
    </article>
  );
}
