import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  BookMarked,
  BookPlus,
  BookOpen,
  Clock,
  Eye,
  FolderTree,
  Library,
  Lock,
  Star,
  UserCheck,
  Users,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { getCurrentUserFromRequest } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  FORMAT_LABELS,
  VISIBILITY_LABELS,
  VISIBILITY_STYLES,
  formatDate,
  formatRating,
} from "@/lib/format";
import { getAdminDashboardStats } from "@/lib/reading";
import { BOOK_FORMATS, BOOK_VISIBILITIES } from "@/lib/types";

export const dynamic = "force-dynamic";

const FORMAT_BAR_COLORS: Record<string, string> = {
  EPUB: "bg-indigo-600",
  TXT: "bg-emerald-600",
  PDF: "bg-rose-500",
  MD: "bg-sky-600",
  MOBI: "bg-amber-600",
  AZW3: "bg-purple-600",
};

const VISIBILITY_BAR_COLORS: Record<string, string> = {
  PUBLIC: "bg-emerald-500",
  RESTRICTED: "bg-indigo-500",
  PRIVATE: "bg-rose-500",
};

const VISIBILITY_DESC: Record<string, string> = {
  PUBLIC: "所有正常登录读者均可见",
  RESTRICTED: "仅管理员与指定授权读者可见",
  PRIVATE: "仅管理员本人可见",
};

export default async function AdminDashboardPage() {
  const user = await getCurrentUserFromRequest();
  if (!user) {
    redirect("/login?next=/admin");
  }
  if (user.role !== "ADMIN") {
    redirect("/");
  }

  const stats = getAdminDashboardStats(getDb());

  const kpiCards = [
    {
      label: "总书籍数",
      value: stats.totalBooks,
      sub: "管理全部电子书与元数据",
      href: "/admin/books",
      icon: BookMarked,
      accent: "text-indigo-600 bg-indigo-50",
    },
    {
      label: "总用户数",
      value: stats.totalUsers,
      sub: `启用账号 ${stats.activeUsers} 人`,
      href: "/admin/users",
      icon: Users,
      accent: "text-sky-600 bg-sky-50",
    },
    {
      label: "丛书数",
      value: stats.totalSeries,
      sub: "系列丛书与卷册编排",
      href: "/admin/series",
      icon: Library,
      accent: "text-violet-600 bg-violet-50",
    },
    {
      label: "分类数",
      value: stats.totalCategories,
      sub: "多级树形目录节点",
      href: "/admin/categories",
      icon: FolderTree,
      accent: "text-emerald-600 bg-emerald-50",
    },
    {
      label: "书架收藏数",
      value: stats.totalShelfItems,
      sub: "读者书架累计藏书",
      href: "/admin/books",
      icon: BookOpen,
      accent: "text-amber-600 bg-amber-50",
    },
    {
      label: "活跃阅读数",
      value: stats.totalReadingSessions,
      sub: "已有阅读进度记录",
      href: "/admin/users",
      icon: UserCheck,
      accent: "text-teal-600 bg-teal-50",
    },
  ];

  const formatTotal = Math.max(
    1,
    Object.values(stats.formatCounts).reduce((acc, n) => acc + n, 0)
  );
  const visibilityTotal = Math.max(
    1,
    Object.values(stats.visibilityCounts).reduce((acc, n) => acc + n, 0)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            运营数据总览
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            欢迎回来，{user.display_name}。实时监控书库规模、格式分布与可见性策略。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href="/admin/books?create=1"
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700"
          >
            <BookPlus className="h-4 w-4" />
            <span>上传新建书籍</span>
          </Link>
          <Link
            href="/admin/users"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50"
          >
            <Lock className="h-4 w-4" />
            <span>分配用户权限</span>
          </Link>
        </div>
      </div>

      {stats.pendingPublishRequests > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5 text-sm text-amber-900">
            <Clock className="h-5 w-5 shrink-0 text-amber-600" />
            <span>
              当前有{" "}
              <strong className="font-bold">
                {stats.pendingPublishRequests} 本
              </strong>{" "}
              读者上传的书籍提交了公开到书库的审核申请，请前往处理。
            </span>
          </div>
          <Link
            href="/admin/books?review=PENDING"
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
          >
            立即审核
          </Link>
        </div>
      )}

      <section aria-label="核心指标" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              href={card.href}
              className="group rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-indigo-200 hover:shadow-md"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  {card.label}
                </span>
                <span
                  className={`flex h-8 w-8 items-center justify-center rounded-lg ${card.accent}`}
                >
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <div className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
                {card.value}
              </div>
              <p className="mt-1 truncate text-xs text-slate-400 group-hover:text-slate-500">
                {card.sub}
              </p>
            </Link>
          );
        })}
      </section>

      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                书籍可见性分布
              </h3>
              <p className="text-xs text-slate-500">
                点击条目可直达筛选后的书籍管理列表
              </p>
            </div>
            <Eye className="h-5 w-5 text-slate-400" />
          </div>

          <div className="space-y-4">
            {BOOK_VISIBILITIES.map((vis) => {
              const count = stats.visibilityCounts[vis];
              const pct =
                stats.totalBooks > 0
                  ? Math.round((count / visibilityTotal) * 100)
                  : 0;
              return (
                <Link
                  key={vis}
                  href={`/admin/books?visibility=${vis}`}
                  className="block rounded-lg p-2 -mx-2 transition hover:bg-slate-50"
                >
                  <div className="mb-1.5 flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${VISIBILITY_STYLES[vis]}`}
                      >
                        {VISIBILITY_LABELS[vis]}
                      </span>
                      <span className="text-xs text-slate-500">
                        {VISIBILITY_DESC[vis]}
                      </span>
                    </div>
                    <span className="font-semibold text-slate-800">
                      {count} 本{" "}
                      <span className="text-xs font-normal text-slate-400">
                        ({pct}%)
                      </span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${VISIBILITY_BAR_COLORS[vis]}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                电子书格式分布
              </h3>
              <p className="text-xs text-slate-500">
                支持 EPUB、TXT、PDF、Markdown、MOBI 多格式原生在线阅读
              </p>
            </div>
            <BookMarked className="h-5 w-5 text-slate-400" />
          </div>

          <div className="space-y-4">
            {BOOK_FORMATS.map((fmt) => {
              const count = stats.formatCounts[fmt];
              const pct =
                stats.totalBooks > 0
                  ? Math.round((count / formatTotal) * 100)
                  : 0;
              return (
                <Link
                  key={fmt}
                  href={`/admin/books?format=${fmt}`}
                  className="block rounded-lg p-2 -mx-2 transition hover:bg-slate-50"
                >
                  <div className="mb-1.5 flex items-center justify-between text-sm">
                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                      {FORMAT_LABELS[fmt]}
                    </span>
                    <span className="font-semibold text-slate-800">
                      {count} 本{" "}
                      <span className="text-xs font-normal text-slate-400">
                        ({pct}%)
                      </span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${FORMAT_BAR_COLORS[fmt]}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              最近上架书目
            </h3>
            <p className="text-xs text-slate-500">
              按最新录入时间展示最近 6 本电子书
            </p>
          </div>
          <Link
            href="/admin/books"
            className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
          >
            全部书籍管理 →
          </Link>
        </div>

        {stats.recentBooks.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-slate-500">
            书库暂无电子书，前往{" "}
            <Link
              href="/admin/books?create=1"
              className="font-medium text-indigo-600 hover:underline"
            >
              书籍管理
            </Link>{" "}
            上传第一本电子书。
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-3">书籍</th>
                  <th className="px-4 py-3">作者</th>
                  <th className="px-4 py-3">分类</th>
                  <th className="px-4 py-3">格式</th>
                  <th className="px-4 py-3">可见性</th>
                  <th className="px-4 py-3">评分</th>
                  <th className="px-4 py-3">出版日期</th>
                  <th className="px-5 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {stats.recentBooks.map((book) => (
                  <tr
                    key={book.id}
                    className="transition hover:bg-slate-50/80"
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <CoverArt
                          title={book.title}
                          author={book.author}
                          coverUrl={book.coverUrl}
                          seed={book.id}
                          className="h-12 w-9 shrink-0 rounded-md"
                        />
                        <div className="min-w-0">
                          <div className="max-w-[240px] truncate font-medium text-slate-900">
                            {book.title}
                          </div>
                          {book.seriesTitle && (
                            <div className="mt-0.5 text-xs text-indigo-600">
                              《{book.seriesTitle}》
                              {book.seriesOrder ? ` · 第${book.seriesOrder}卷` : ""}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{book.author}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {book.categoryName || "未分类"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {book.format}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${VISIBILITY_STYLES[book.visibility]}`}
                      >
                        {VISIBILITY_LABELS[book.visibility]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {book.rating !== null ? (
                        <span className="inline-flex items-center gap-1 font-medium text-amber-700">
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                          {formatRating(book.rating)}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">暂无</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDate(book.publishDate)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          href="/admin/books"
                          className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
                        >
                          书籍管理
                        </Link>
                        <Link
                          href={`/read/${book.publicId}`}
                          className="rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                        >
                          在线阅读
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
