import React from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Bookmark,
  FolderTree,
  LogIn,
  Shield,
  Sparkles,
  Star,
  UserPlus,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { BookCard } from "@/components/BookCard";
import { Navbar } from "@/components/Navbar";
import { toPublicUser } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { listProgressForUser } from "@/lib/reading";
import { listSeriesForUser } from "@/lib/series";
import { getPageUser } from "@/lib/session";

function formatLocationLabel(
  format: string,
  location: {
    chapterIndex?: number;
    pageNumber?: number;
    totalPages?: number;
    lastChapterTitle?: string;
  }
): string {
  if (format === "PDF" && location.pageNumber) {
    return `第 ${location.pageNumber}${location.totalPages ? ` / ${location.totalPages}` : ""} 页`;
  }
  if (location.lastChapterTitle) {
    return location.lastChapterTitle;
  }
  if (typeof location.chapterIndex === "number") {
    return `第 ${location.chapterIndex + 1} 章`;
  }
  return "上次阅读位置";
}

export default async function HomePage() {
  const user = await getPageUser();
  const isAuthenticated = user !== null;
  const publicUser = user ? toPublicUser(user) : null;
  const actor = user ?? PUBLIC_READER_ACTOR;

  const { books: recentBooks } = listBooksForUser(actor, {
    sort: "recent",
    page: 1,
    pageSize: 8,
  });

  const { books: highRatedBooks } = listBooksForUser(actor, {
    minRating: 8.5,
    sort: "rating",
    page: 1,
    pageSize: 8,
  });

  const continueReading = isAuthenticated
    ? listProgressForUser(user)
        .filter((item) => item.progressPercent > 0)
        .slice(0, 6)
    : [];

  const allSeries = listSeriesForUser(actor);
  const featuredSeries = (
    allSeries.some((s) => s.bookCount > 0)
      ? allSeries.filter((s) => s.bookCount > 0)
      : allSeries
  ).slice(0, 4);

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />

      <main className="mx-auto max-w-7xl space-y-10 px-4 py-8 sm:px-6 lg:px-8">
        {/* Hero Welcome */}
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 px-6 py-8 text-white shadow-md sm:px-8 sm:py-10">
          <div className="relative z-10 flex flex-col justify-between gap-6 md:flex-row md:items-center">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-amber-200">
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {publicUser?.role === "ADMIN"
                    ? "管理员全库视角"
                    : isAuthenticated
                      ? "专属授权阅览室"
                      : "公开阅览空间"}
                </span>
              </div>
              <h1 className="mt-3 font-serif text-2xl font-bold tracking-wide sm:text-3xl">
                {isAuthenticated && publicUser
                  ? `欢迎回来，${publicUser.displayName}`
                  : "欢迎来到墨卷书阁"}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-300">
                {isAuthenticated
                  ? "墨卷书阁为您精选收录 EPUB、TXT、PDF、Markdown 与 MOBI 电子书。所有书目均已按您的账号权限严格隔离，随时畅享纯净排版与自动续读体验。"
                  : "精选公开电子书无需登录即可在线畅读。如需管理个人书架、记录阅读进度与笔记，请登录或注册读者账号。"}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/books"
                className="inline-flex items-center gap-2 rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-sm transition-colors hover:bg-amber-300"
              >
                <BookOpen className="h-4 w-4" />
                <span>{isAuthenticated ? "探索书库" : "浏览公开书库"}</span>
              </Link>
              {isAuthenticated ? (
                <>
                  <Link
                    href="/shelf"
                    className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/20"
                  >
                    <Bookmark className="h-4 w-4" />
                    <span>我的书架</span>
                  </Link>
                  {publicUser?.role === "ADMIN" && (
                    <Link
                      href="/admin"
                      className="inline-flex items-center gap-2 rounded-lg border border-indigo-300/40 bg-indigo-500/25 px-4 py-2.5 text-sm font-medium text-indigo-100 transition-colors hover:bg-indigo-500/40"
                    >
                      <Shield className="h-4 w-4" />
                      <span>管理后台</span>
                    </Link>
                  )}
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/20"
                  >
                    <LogIn className="h-4 w-4" />
                    <span>登录</span>
                  </Link>
                  <Link
                    href="/register"
                    className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/20"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>注册账号</span>
                  </Link>
                </>
              )}
            </div>
          </div>
        </section>

        {/* Continue Reading (Authenticated Users Only) */}
        {isAuthenticated && (
          <section>
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-serif text-xl font-bold text-slate-900">
                  继续阅读
                </h2>
                <p className="text-xs text-slate-500">
                  自动记录上次阅读章节与页码，随时无缝续读
                </p>
              </div>
              <Link
                href="/shelf"
                className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800"
              >
                <span>查看我的书架</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            {continueReading.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center">
                <p className="text-sm text-slate-500">
                  您还没有正在阅读的书籍，不妨前往书库挑选一本好书开启阅读。
                </p>
                <Link
                  href="/books"
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  <span>去书库选书</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {continueReading.map(({ book, progressPercent, location }) => (
                  <div
                    key={book.id}
                    className="flex gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md"
                  >
                    <Link
                      href={`/books/${book.publicId}`}
                      className="w-20 shrink-0 overflow-hidden rounded-lg"
                    >
                      <CoverArt
                        title={book.title}
                        author={book.author}
                        coverUrl={book.coverUrl}
                        seed={book.id}
                        className="aspect-[3/4] w-full"
                      />
                    </Link>
                    <div className="flex min-w-0 flex-1 flex-col justify-between">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            {book.format}
                          </span>
                          <span className="truncate text-xs text-slate-500">
                            {book.author}
                          </span>
                        </div>
                        <Link
                          href={`/books/${book.publicId}`}
                          className="mt-1 line-clamp-1 font-serif text-base font-bold text-slate-900 hover:text-indigo-700"
                        >
                          {book.title}
                        </Link>
                        <p className="mt-1 truncate text-xs text-slate-500">
                          {formatLocationLabel(book.format, location)}
                        </p>
                      </div>

                      <div className="mt-3">
                        <div className="mb-1 flex items-center justify-between text-xs">
                          <span className="text-slate-400">已读进度</span>
                          <span className="font-semibold text-indigo-600">
                            {progressPercent}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-indigo-600"
                            style={{
                              width: `${Math.min(100, Math.max(2, progressPercent))}%`,
                            }}
                          />
                        </div>
                        <div className="mt-3">
                          <Link
                            href={`/read/${book.publicId}`}
                            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            <span>继续阅读</span>
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Recent Arrivals */}
        <section>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-serif text-xl font-bold text-slate-900">
                最近上新
              </h2>
              <p className="text-xs text-slate-500">
                最新录入与上架的电子书
              </p>
            </div>
            <Link
              href="/books"
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800"
            >
              <span>全部书库</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {recentBooks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center text-sm text-slate-500">
              当前暂无可浏览的书籍。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {recentBooks.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  isAuthenticated={isAuthenticated}
                />
              ))}
            </div>
          )}
        </section>

        {/* High Rated Picks */}
        <section>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="flex items-center gap-2 font-serif text-xl font-bold text-slate-900">
                <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
                <span>高分推荐</span>
              </h2>
              <p className="text-xs text-slate-500">
                评分 8.5 分及以上的馆藏佳作
              </p>
            </div>
            <Link
              href="/books"
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800"
            >
              <span>浏览高分榜</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {highRatedBooks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center text-sm text-slate-500">
              暂无评分 8.5 以上的推荐书目。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {highRatedBooks.map((book) => (
                <BookCard
                  key={book.id}
                  book={book}
                  isAuthenticated={isAuthenticated}
                />
              ))}
            </div>
          )}
        </section>

        {/* Featured Series */}
        <section>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-serif text-xl font-bold text-slate-900">
                丛书专区
              </h2>
              <p className="text-xs text-slate-500">
                按系列卷序完整收录，点击进入按卷阅读
              </p>
            </div>
            <Link
              href="/series"
              className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-800"
            >
              <span>全部丛书</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {featuredSeries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-8 text-center text-sm text-slate-500">
              当前暂无可浏览的丛书系列。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              {featuredSeries.map((series) => (
                <Link
                  key={series.id}
                  href={`/series/${series.id}`}
                  className="group flex gap-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md"
                >
                  <div className="w-24 shrink-0 overflow-hidden rounded-lg">
                    <CoverArt
                      title={series.title}
                      author={series.publisher ?? undefined}
                      coverUrl={series.coverUrl}
                      seed={`series-${series.id}`}
                      className="aspect-[3/4] w-full"
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex items-center gap-2 text-xs text-indigo-600">
                      <FolderTree className="h-3.5 w-3.5" />
                      <span>
                        共 {series.bookCount} 卷可阅读
                        {series.totalBookCount !== series.bookCount
                          ? `（全套 ${series.totalBookCount} 卷）`
                          : ""}
                      </span>
                    </div>
                    <h3 className="mt-1.5 font-serif text-lg font-bold text-slate-900 group-hover:text-indigo-700">
                      {series.title}
                    </h3>
                    {series.publisher && (
                      <p className="mt-0.5 text-xs text-slate-500">
                        {series.publisher}
                      </p>
                    )}
                    <p className="mt-2 line-clamp-2 text-sm text-slate-600">
                      {series.description || "暂无丛书简介"}
                    </p>
                    <span className="mt-auto inline-flex items-center gap-1 pt-3 text-xs font-medium text-indigo-600 group-hover:translate-x-0.5 transition-transform">
                      <span>查看全套卷册</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
