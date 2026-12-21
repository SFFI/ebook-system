"use client";

import React, { useState } from "react";
import { BookOpen, Loader2, Search, Sparkles, X } from "lucide-react";
import type {
  ExternalBookMetadata,
  MetadataSource,
} from "@/lib/book-metadata";

interface MetadataLookupPanelProps {
  onApply: (meta: ExternalBookMetadata, downloadedCoverUrl: string | null) => void;
  defaultQuery?: string;
  compact?: boolean;
}

type SourceFilter = "all" | MetadataSource;

const SOURCE_TABS: Array<{ key: SourceFilter; label: string }> = [
  { key: "all", label: "全部来源" },
  { key: "douban", label: "豆瓣读书" },
  { key: "weread", label: "微信读书" },
];

export function MetadataLookupPanel({
  onApply,
  defaultQuery = "",
  compact = false,
}: MetadataLookupPanelProps) {
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<SourceFilter>("all");
  const [query, setQuery] = useState(defaultQuery);
  const [loading, setLoading] = useState(false);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [results, setResults] = useState<ExternalBookMetadata[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSearch() {
    const trimmed = query.trim();
    if (!trimmed) {
      setError("请输入书名、ISBN 或豆瓣书籍链接");
      return;
    }

    setLoading(true);
    setError(null);
    setNotice(null);
    setWarnings([]);
    try {
      const params = new URLSearchParams({ source, q: trimmed });
      const res = await fetch(`/api/metadata/search?${params.toString()}`);
      const data = (await res.json()) as {
        items?: ExternalBookMetadata[];
        warnings?: string[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "检索书籍信息失败");
        setResults([]);
        return;
      }
      const items = Array.isArray(data.items) ? data.items : [];
      setResults(items);
      if (Array.isArray(data.warnings)) setWarnings(data.warnings);
      if (items.length === 0) {
        setNotice("未检索到匹配的书籍，请尝试更换关键词或切换检索来源。");
      }
    } catch {
      setError("网络请求失败，请稍后重试");
    } finally {
      setLoading(false);
    }
  }

  async function handleApplyItem(item: ExternalBookMetadata) {
    const key = `${item.source}-${item.externalId}`;
    setApplyingKey(key);
    setError(null);
    setNotice(null);
    let downloadedCoverUrl: string | null = null;

    if (item.coverUrl) {
      try {
        const res = await fetch("/api/metadata/fetch-cover", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ coverUrl: item.coverUrl }),
        });
        if (res.ok) {
          const data = (await res.json()) as { coverUrl?: string };
          downloadedCoverUrl = data.coverUrl ?? null;
        }
      } catch {
        // fall back gracefully if remote cover cannot be fetched
      }
    }

    onApply(item, downloadedCoverUrl);
    setApplyingKey(null);
    setNotice(
      downloadedCoverUrl
        ? `已从${item.source === "douban" ? "豆瓣读书" : "微信读书"}回填元数据与封面`
        : `已从${item.source === "douban" ? "豆瓣读书" : "微信读书"}回填书籍信息`
    );
  }

  return (
    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-indigo-800 hover:bg-indigo-50/80"
      >
        <span className="inline-flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
          <span>从微信读书 / 豆瓣拉取书籍基础信息</span>
        </span>
        <span className="text-[11px] font-medium text-indigo-600">
          {open ? "收起" : "展开检索"}
        </span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-indigo-100 bg-white p-3.5 rounded-b-xl">
          {/* Not a <form>: this panel sits inside the edit/upload dialog's
              parent <form>, and nested forms break submit propagation in the
              browser (the event never reaches React's onSubmit and the page
              performs a native GET navigation, closing the dialog). */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
                {SOURCE_TABS.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setSource(tab.key)}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      source === tab.key
                        ? "bg-white text-indigo-700 shadow-2xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {!compact && (
                <span className="text-[11px] text-slate-400">
                  支持书名、ISBN 或豆瓣书籍链接
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      // Prevent implicit submission of the outer dialog form
                      e.preventDefault();
                      void handleSearch();
                    }
                  }}
                  placeholder="输入书名、ISBN 或豆瓣链接，例如：三体"
                  aria-label="外部书源检索关键词"
                  className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleSearch()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{loading ? "检索中..." : "拉取信息"}</span>
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-500 hover:text-rose-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
              {warnings.join("；")}
            </div>
          )}

          {notice && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
              {notice}
            </div>
          )}

          {results.length > 0 && (
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {results.map((item) => {
                const key = `${item.source}-${item.externalId}`;
                const busy = applyingKey === key;
                return (
                  <div
                    key={key}
                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 transition hover:border-indigo-200 hover:bg-indigo-50/30"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      {item.coverUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.coverUrl}
                          alt={item.title}
                          className="h-14 w-10 shrink-0 rounded object-cover bg-slate-200"
                        />
                      ) : (
                        <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded bg-slate-200 text-slate-400">
                          <BookOpen className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold text-white ${
                              item.source === "douban"
                                ? "bg-emerald-600"
                                : "bg-sky-600"
                            }`}
                          >
                            {item.source === "douban" ? "豆瓣" : "微信读书"}
                          </span>
                          <span className="truncate text-xs font-semibold text-slate-900">
                            {item.title}
                          </span>
                          {item.rating !== null && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">
                              {item.rating.toFixed(1)}分
                              {item.ratingCount ? ` · ${item.ratingCount}人` : ""}
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[11px] text-slate-600">
                          {item.author}
                          {item.publisher ? ` · ${item.publisher}` : ""}
                          {item.publishDate ? ` · ${item.publishDate}` : ""}
                        </p>
                        {item.summary && (
                          <p className="line-clamp-2 text-[11px] text-slate-500">
                            {item.summary}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={applyingKey !== null}
                      onClick={() => handleApplyItem(item)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-600 hover:text-white disabled:opacity-50"
                    >
                      {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                      <span>{busy ? "回填中" : "使用此书"}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
