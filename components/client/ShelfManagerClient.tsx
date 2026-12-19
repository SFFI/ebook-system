"use client";

import React, { useState } from "react";
import Link from "next/link";
import { BookOpen, Bookmark, Calendar, Trash2 } from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import {
  SHELF_STATUS_LABELS,
  SHELF_STATUS_STYLES,
  formatDate,
} from "@/lib/format";
import { SHELF_STATUSES } from "@/lib/types";
import type { ShelfStatus } from "@/lib/types";
import type { ShelfBookItem } from "@/lib/reading";

interface ShelfManagerClientProps {
  initialItems: ShelfBookItem[];
}

type TabFilter = "ALL" | ShelfStatus;

const TAB_ITEMS: Array<{ key: TabFilter; label: string }> = [
  { key: "ALL", label: "全部" },
  { key: "WANT_TO_READ", label: "想读" },
  { key: "READING", label: "在读" },
  { key: "FINISHED", label: "已读" },
  { key: "DROPPED", label: "搁置" },
];

export function ShelfManagerClient({ initialItems }: ShelfManagerClientProps) {
  const [items, setItems] = useState<ShelfBookItem[]>(initialItems);
  const [activeTab, setActiveTab] = useState<TabFilter>("ALL");
  const [busyBookId, setBusyBookId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2400);
  }

  async function handleStatusChange(bookId: number, nextStatus: ShelfStatus) {
    setBusyBookId(bookId);
    try {
      const res = await fetch(`/api/shelf/${bookId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        setItems((prev) =>
          prev.map((item) =>
            item.id === bookId ? { ...item, shelfStatus: nextStatus } : item
          )
        );
        showToast(`已切换为「${SHELF_STATUS_LABELS[nextStatus]}」`);
      }
    } finally {
      setBusyBookId(null);
    }
  }

  async function handleRemove(bookId: number) {
    setBusyBookId(bookId);
    try {
      const res = await fetch(`/api/shelf/${bookId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setItems((prev) => prev.filter((item) => item.id !== bookId));
        showToast("已从书架移出");
      }
    } finally {
      setBusyBookId(null);
    }
  }

  const counts: Record<TabFilter, number> = {
    ALL: items.length,
    WANT_TO_READ: items.filter((i) => i.shelfStatus === "WANT_TO_READ").length,
    READING: items.filter((i) => i.shelfStatus === "READING").length,
    FINISHED: items.filter((i) => i.shelfStatus === "FINISHED").length,
    DROPPED: items.filter((i) => i.shelfStatus === "DROPPED").length,
  };

  const visibleItems =
    activeTab === "ALL"
      ? items
      : items.filter((item) => item.shelfStatus === activeTab);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            我的书架
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            管理您的收藏书目、调整阅读分类状态并随时继续上次阅读进度
          </p>
        </div>
        {toast && (
          <div className="rounded-full bg-slate-900 px-3.5 py-1 text-xs font-medium text-white shadow">
            {toast}
          </div>
        )}
      </div>

      {/* Status Tabs */}
      <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-200/90 bg-white p-3 shadow-sm">
        {TAB_ITEMS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors ${
                active
                  ? "bg-slate-900 text-white shadow-sm"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs ${
                  active
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-500"
                }`}
              >
                {counts[tab.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Shelf Items */}
      {visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <Bookmark className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 font-serif text-lg font-bold text-slate-800">
            {activeTab === "ALL"
              ? "书架空空如也"
              : `「${SHELF_STATUS_LABELS[activeTab]}」分类下暂无书籍`}
          </p>
          <p className="mt-1 text-sm text-slate-500">
            前往书库浏览授权书目，点击「加入书架」即可在此统一追踪阅读状态。
          </p>
          <Link
            href="/books"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
          >
            <span>前往书库选书</span>
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => {
            const progress = Math.round(item.progressPercent ?? 0);
            const isBusy = busyBookId === item.id;
            return (
              <article
                key={item.id}
                className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm transition-shadow hover:shadow-md sm:flex-row sm:items-center sm:p-5"
              >
                <div className="w-20 shrink-0 self-start">
                  <Link href={`/books/${item.id}`}>
                    <CoverArt
                      title={item.title}
                      author={item.author}
                      coverUrl={item.coverUrl}
                      seed={item.id}
                      className="aspect-[3/4] w-full"
                    />
                  </Link>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {item.format}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        SHELF_STATUS_STYLES[item.shelfStatus]
                      }`}
                    >
                      {SHELF_STATUS_LABELS[item.shelfStatus]}
                    </span>
                    {item.seriesTitle && (
                      <span className="truncate text-xs text-indigo-600">
                        {item.seriesTitle}
                        {item.seriesOrder ? ` · 第${item.seriesOrder}卷` : ""}
                      </span>
                    )}
                  </div>

                  <Link
                    href={`/books/${item.id}`}
                    className="mt-1.5 block truncate font-serif text-lg font-bold text-slate-900 hover:text-indigo-700"
                  >
                    {item.title}
                  </Link>

                  <p className="mt-0.5 text-sm text-slate-500">
                    {item.author}
                    {item.publisher ? ` · ${item.publisher}` : ""}
                  </p>

                  <p className="mt-1 inline-flex items-center gap-1 text-xs text-slate-400">
                    <Calendar className="h-3.5 w-3.5" />
                    <span>出版日期：{formatDate(item.publishDate)}</span>
                  </p>

                  {/* Progress Bar */}
                  <div className="mt-3 max-w-md">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-500">阅读进度</span>
                      <span className="font-semibold text-indigo-600">
                        {progress}%
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-indigo-600 transition-all"
                        style={{
                          width: `${Math.min(100, Math.max(progress > 0 ? 2 : 0, progress))}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-slate-100 pt-3 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                  <Link
                    href={`/read/${item.id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>{progress > 0 ? "继续阅读" : "开始阅读"}</span>
                  </Link>

                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`修改《${item.title}》书架状态`}
                      disabled={isBusy}
                      value={item.shelfStatus}
                      onChange={(e) =>
                        handleStatusChange(
                          item.id,
                          e.target.value as ShelfStatus
                        )
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    >
                      {SHELF_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {SHELF_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleRemove(item.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>移出书架</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
