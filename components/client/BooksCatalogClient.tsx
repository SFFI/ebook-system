"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Filter,
  FolderOpen,
  Layers,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { BookCard } from "@/components/BookCard";
import { SeriesCatalogCard } from "@/components/SeriesCatalogCard";
import { CATALOG_PAGE_SIZE } from "@/lib/pagination";
import { BOOK_FORMATS } from "@/lib/types";
import type { BookFormat, BookItem, CategoryTreeNode, ShelfStatus } from "@/lib/types";
import type { SeriesSummary } from "@/lib/series";

type SortOption = "recent" | "rating" | "publishDate" | "title";

interface InitialFilters {
  q: string;
  categoryId: number | null;
  seriesId: number | null;
  tag: string;
  format: BookFormat | null;
  minRating: number | null;
}

interface BooksCatalogClientProps {
  initialBooks: BookItem[];
  initialTotal: number;
  initialAllTags: string[];
  categoryTree: CategoryTreeNode[];
  seriesList: SeriesSummary[];
  initialFilters: InitialFilters;
  isAuthenticated?: boolean;
}

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: "recent", label: "最近上架" },
  { value: "rating", label: "评分最高" },
  { value: "publishDate", label: "出版日期" },
  { value: "title", label: "书名排序" },
];

const MIN_RATING_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: "不限" },
  { value: 8, label: "8.0+" },
  { value: 9, label: "9.0+" },
];

function countSubtreeBooks(node: CategoryTreeNode): number {
  return node.bookCount + node.children.reduce((acc, c) => acc + countSubtreeBooks(c), 0);
}

export function BooksCatalogClient({
  initialBooks,
  initialTotal,
  initialAllTags,
  categoryTree,
  seriesList,
  initialFilters,
  isAuthenticated = true,
}: BooksCatalogClientProps) {
  const [books, setBooks] = useState<BookItem[]>(initialBooks);
  const [total, setTotal] = useState<number>(initialTotal);
  const [page, setPage] = useState<number>(1);
  const [allTags, setAllTags] = useState<string[]>(initialAllTags);
  const [q, setQ] = useState(initialFilters.q);
  const [categoryId, setCategoryId] = useState<number | null>(
    initialFilters.categoryId
  );
  const [seriesId, setSeriesId] = useState<number | null>(initialFilters.seriesId);
  const [format, setFormat] = useState<BookFormat | null>(initialFilters.format);
  const [minRating, setMinRating] = useState<number | null>(
    initialFilters.minRating
  );
  const [tag, setTag] = useState<string>(initialFilters.tag);
  const [sort, setSort] = useState<SortOption>("recent");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const isFirstRender = useRef(true);
  const resultsRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set("q", q.trim());
        if (categoryId !== null) params.set("categoryId", String(categoryId));
        if (seriesId !== null) params.set("seriesId", String(seriesId));
        if (format) params.set("format", format);
        if (minRating !== null) params.set("minRating", String(minRating));
        if (tag) params.set("tag", tag);
        params.set("sort", sort);
        params.set("page", String(page));
        params.set("pageSize", String(CATALOG_PAGE_SIZE));

        const res = await fetch(`/api/books?${params.toString()}`, {
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as {
            books: BookItem[];
            total: number;
            allTags: string[];
            page?: number;
          };
          setBooks(data.books);
          setTotal(data.total);
          setLoadError(null);
          if (data.allTags) setAllTags(data.allTags);
          if (typeof data.page === "number" && data.page !== page) {
            setPage(data.page);
          }
        } else {
          setLoadError("书籍列表加载失败，请重试");
        }
      } catch {
        if (!controller.signal.aborted) {
          setLoadError("书籍列表加载失败，请重试");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, categoryId, seriesId, format, minRating, tag, sort, page]);

  // Any filter change restarts from the first page
  useEffect(() => {
    setPage(1);
  }, [q, categoryId, seriesId, format, minRating, tag, sort]);

  function handleReset() {
    setQ("");
    setCategoryId(null);
    setSeriesId(null);
    setFormat(null);
    setMinRating(null);
    setTag("");
    setSort("recent");
  }

  function handleShelfChange(
    bookId: number,
    isOnShelf: boolean,
    status: ShelfStatus | null
  ) {
    setBooks((prev) =>
      prev.map((b) =>
        b.id === bookId ? { ...b, isOnShelf, shelfStatus: status } : b
      )
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));

  function goToPage(next: number) {
    const clamped = Math.min(totalPages, Math.max(1, next));
    if (clamped === page) return;
    setPage(clamped);
    resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const hasActiveFilters = Boolean(
    q.trim() ||
      categoryId !== null ||
      seriesId !== null ||
      format !== null ||
      minRating !== null ||
      tag
  );

  const activeFilterCount = [
    categoryId !== null,
    seriesId !== null,
    format !== null,
    minRating !== null,
    Boolean(tag),
  ].filter(Boolean).length;

  const seriesMetaById = useMemo(
    () => new Map(seriesList.map((s) => [s.id, s])),
    [seriesList]
  );

  const activeSeriesFilter = seriesId !== null ? seriesMetaById.get(seriesId) ?? null : null;

  type CatalogEntry =
    | { kind: "book"; key: string; book: BookItem }
    | {
        kind: "series";
        key: string;
        seriesId: number;
        seriesTitle: string;
        seriesMeta: SeriesSummary | null;
        volumes: BookItem[];
        totalAccessibleCount: number;
      };

  const catalogEntries = useMemo<CatalogEntry[]>(() => {
    // When explicitly filtering to a single series in the sidebar, show its volumes directly
    if (seriesId !== null) {
      return books.map((book) => ({
        kind: "book",
        key: `book-${book.id}`,
        book,
      }));
    }

    const entries: CatalogEntry[] = [];
    const seriesEntryMap = new Map<number, Extract<CatalogEntry, { kind: "series" }>>();

    for (const book of books) {
      if (book.seriesId === null) {
        entries.push({ kind: "book", key: `book-${book.id}`, book });
        continue;
      }

      let existing = seriesEntryMap.get(book.seriesId);
      if (!existing) {
        const meta = seriesMetaById.get(book.seriesId) ?? null;
        existing = {
          kind: "series",
          key: `series-${book.seriesId}`,
          seriesId: book.seriesId,
          seriesTitle: book.seriesTitle || meta?.title || "未命名丛书",
          seriesMeta: meta,
          volumes: [],
          totalAccessibleCount: meta?.bookCount ?? 0,
        };
        seriesEntryMap.set(book.seriesId, existing);
        entries.push(existing);
      }
      existing.volumes.push(book);
    }

    for (const entry of seriesEntryMap.values()) {
      if (entry.totalAccessibleCount < entry.volumes.length) {
        entry.totalAccessibleCount = entry.volumes.length;
      }
    }

    return entries;
  }, [books, seriesId, seriesMetaById]);

  const seriesEntryCount = useMemo(
    () => catalogEntries.filter((e) => e.kind === "series").length,
    [catalogEntries]
  );
  const singleBookEntryCount = catalogEntries.length - seriesEntryCount;

  function renderCategoryTree(nodes: CategoryTreeNode[], depth = 0) {
    return nodes.map((node) => {
      const active = categoryId === node.id;
      const subtreeCount = countSubtreeBooks(node);
      return (
        <div key={node.id}>
          <button
            type="button"
            onClick={() => setCategoryId(active ? null : node.id)}
            style={{ paddingLeft: `${12 + depth * 16}px` }}
            className={`flex w-full items-center justify-between rounded-lg py-2 pr-3 text-left text-sm transition-colors ${
              active
                ? "bg-slate-900 font-medium text-white"
                : depth === 0
                  ? "font-medium text-slate-800 hover:bg-slate-100"
                  : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              {depth > 0 && (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" />
              )}
              <span className="truncate">{node.name}</span>
            </span>
            <span
              className={`ml-2 shrink-0 rounded-full px-1.5 py-0.5 text-[11px] ${
                active
                  ? "bg-white/20 text-white"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              {depth === 0 ? subtreeCount : node.bookCount}
            </span>
          </button>
          {node.children.length > 0 && (
            <div className="mt-0.5 space-y-0.5">
              {renderCategoryTree(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });
  }

  const filterSidebarContent = (
    <div className="space-y-6">
      {/* Category Tree */}
      <div>
        <div className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">
          <FolderOpen className="h-3.5 w-3.5" />
          <span>分类目录</span>
        </div>
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => setCategoryId(null)}
            className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
              categoryId === null
                ? "bg-slate-900 font-medium text-white"
                : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            <span>全部分类</span>
          </button>
          {renderCategoryTree(categoryTree)}
        </div>
      </div>

      {/* Series Selector */}
      {seriesList.length > 0 && (
        <div className="border-t border-slate-100 pt-5">
          <label
            htmlFor="series-filter-select"
            className="mb-2 block text-xs font-semibold tracking-wider text-slate-500 uppercase"
          >
            所属丛书
          </label>
          <select
            id="series-filter-select"
            value={seriesId ?? ""}
            onChange={(e) =>
              setSeriesId(e.target.value ? Number(e.target.value) : null)
            }
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">全部丛书</option>
            {seriesList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} ({s.bookCount})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Format Filter */}
      <div className="border-t border-slate-100 pt-5">
        <div className="mb-2.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">
          文件格式
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setFormat(null)}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
              format === null
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            全部
          </button>
          {BOOK_FORMATS.map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => setFormat(format === fmt ? null : fmt)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                format === fmt
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {fmt}
            </button>
          ))}
        </div>
      </div>

      {/* Min Rating Filter */}
      <div className="border-t border-slate-100 pt-5">
        <div className="mb-2.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">
          最低评分
        </div>
        <div className="flex flex-wrap gap-1.5">
          {MIN_RATING_OPTIONS.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => setMinRating(opt.value)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                minRating === opt.value
                  ? "bg-amber-500 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tag Chips */}
      {allTags.length > 0 && (
        <div className="border-t border-slate-100 pt-5">
          <div className="mb-2.5 text-xs font-semibold tracking-wider text-slate-500 uppercase">
            热门标签
          </div>
          <div className="flex flex-wrap gap-1.5">
            {allTags.map((t) => {
              const active = tag === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTag(active ? "" : t)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                    active
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                  }`}
                >
                  #{t}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {hasActiveFilters && (
        <div className="border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>重置筛选</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header & Search Bar */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="font-serif text-2xl font-bold text-slate-900">
              书库检索与筛选
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              当前账号仅展示已获授权的电子书，支持分类树、丛书、格式、评分与标签组合筛选
            </p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:w-80">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="搜索书名、作者、出版社、ISBN..."
                aria-label="搜索书名、作者、出版社、ISBN"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
              {q && (
                <button
                  type="button"
                  onClick={() => setQ("")}
                  aria-label="清空搜索"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="books-sort" className="sr-only">
                排序方式
              </label>
              <select
                id="books-sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortOption)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setMobileFilterOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 lg:hidden"
              >
                <SlidersHorizontal className="h-4 w-4" />
                <span>筛选</span>
                {activeFilterCount > 0 && (
                  <span className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] text-white">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile filter drawer */}
        {mobileFilterOpen && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 lg:hidden">
            <div className="mb-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800">
                <Filter className="h-4 w-4" />
                筛选条件
              </span>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {filterSidebarContent}
          </div>
        )}
      </div>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* Desktop Sidebar */}
        <aside className="hidden h-fit rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm lg:block">
          {filterSidebarContent}
        </aside>

        {/* Results */}
        <section ref={resultsRef}>
          {activeSeriesFilter && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-2.5 text-xs text-indigo-900">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Layers className="h-4 w-4 text-indigo-600" />
                当前筛选丛书：《{activeSeriesFilter.title}》（直接展示各卷单册）
              </span>
              <Link
                href={`/series/${activeSeriesFilter.id}`}
                className="font-semibold text-indigo-700 hover:text-indigo-900"
              >
                前往丛书主页选读 →
              </Link>
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm text-slate-600">
              <span>
                共找到 <strong className="text-slate-900">{total}</strong> 本
                {seriesEntryCount > 0 && (
                  <span className="ml-1 text-xs text-slate-500">
                    （本页 {catalogEntries.length} 项，含 {seriesEntryCount} 套丛书
                    {singleBookEntryCount > 0
                      ? `、${singleBookEntryCount} 本单书`
                      : ""}
                    ）
                  </span>
                )}
              </span>
              {loading && (
                <span className="inline-flex items-center gap-1.5 text-xs text-indigo-600">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
                  检索中...
                </span>
              )}
              {!loading && loadError && (
                <span className="text-xs font-medium text-rose-600">{loadError}</span>
              )}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>重置筛选</span>
              </button>
            )}
          </div>

          {catalogEntries.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
              <p className="font-serif text-lg font-bold text-slate-800">
                未找到符合条件的电子书
              </p>
              <p className="mt-1 text-sm text-slate-500">
                请尝试调整关键词、分类或筛选条件。
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>重置筛选</span>
                </button>
              )}
            </div>
          ) : (
            <div
              className={`grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 transition-opacity ${
                loading ? "opacity-60" : "opacity-100"
              }`}
            >
              {catalogEntries.map((entry) =>
                entry.kind === "series" ? (
                  <SeriesCatalogCard
                    key={entry.key}
                    seriesId={entry.seriesId}
                    seriesTitle={entry.seriesTitle}
                    seriesCoverUrl={entry.seriesMeta?.coverUrl ?? null}
                    seriesPublisher={entry.seriesMeta?.publisher ?? null}
                    volumes={entry.volumes}
                    totalAccessibleCount={entry.totalAccessibleCount}
                    searchQuery={q}
                    isAuthenticated={isAuthenticated}
                  />
                ) : (
                  <BookCard
                    key={entry.key}
                    book={entry.book}
                    isAuthenticated={isAuthenticated}
                    onShelfChange={handleShelfChange}
                  />
                )
              )}
            </div>
          )}

          {totalPages > 1 && (
            <nav
              aria-label="书库分页"
              className="mt-6 flex items-center justify-center gap-3"
            >
              <button
                type="button"
                onClick={() => goToPage(page - 1)}
                disabled={page <= 1 || loading}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>上一页</span>
              </button>
              <span className="min-w-[150px] text-center text-xs text-slate-600">
                第 <strong className="text-slate-900">{page}</strong> /{" "}
                {totalPages} 页（共 {total} 本）
              </span>
              <button
                type="button"
                onClick={() => goToPage(page + 1)}
                disabled={page >= totalPages || loading}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span>下一页</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}
