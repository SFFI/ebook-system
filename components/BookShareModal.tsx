"use client";

import React, { useEffect, useState } from "react";
import { Check, Copy, Link2, Loader2, RefreshCw, Share2, X } from "lucide-react";
import type { BookItem } from "@/lib/types";

interface BookShareModalProps {
  book: BookItem;
  onClose: () => void;
}

export function BookShareModal({ book, onClose }: BookShareModalProps) {
  const [loading, setLoading] = useState(book.visibility !== "PUBLIC");
  const [resetting, setResetting] = useState(false);
  const [isPublic, setIsPublic] = useState(book.visibility === "PUBLIC");
  const [sharePath, setSharePath] = useState(`/read/${book.publicId}`);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadShareInfo(reset = false) {
    setError(null);
    if (reset) setResetting(true);
    else setLoading(true);

    try {
      const res = await fetch(`/api/books/${book.publicId}/share`, {
        method: reset ? "POST" : "GET",
      });
      const data = (await res.json()) as {
        isPublic?: boolean;
        sharePath?: string;
        error?: string;
      };
      if (!res.ok || !data.sharePath) {
        setError(data.error || "获取分享链接失败");
        return;
      }
      setIsPublic(Boolean(data.isPublic));
      setSharePath(data.sharePath);
    } catch {
      setError("网络请求失败，请稍后重试");
    } finally {
      setLoading(false);
      setResetting(false);
    }
  }

  useEffect(() => {
    if (book.visibility === "PUBLIC") {
      setIsPublic(true);
      setSharePath(`/read/${book.publicId}`);
      setLoading(false);
      return;
    }
    void loadShareInfo(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.publicId, book.visibility]);

  const fullUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}${sharePath}`
      : sharePath;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setError("复制失败，请手动选中链接复制");
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="分享书籍链接"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <Share2 className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">分享书籍</h3>
              <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">
                《{book.title}》
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭分享弹窗"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
              isPublic
                ? "border-emerald-200 bg-emerald-50/80 text-emerald-800"
                : "border-indigo-200 bg-indigo-50/80 text-indigo-900"
            }`}
          >
            {isPublic ? (
              <>
                <strong>公开书籍链接：</strong>
                任何人打开此链接，无需登录即可直接在线阅读。
              </>
            ) : (
              <>
                <strong>个人/受限书籍分享链接：</strong>
                被分享者打开链接后需先登录（或注册），登录成功后系统将自动为其新增可见权限并加入书架。
              </>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
            >
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="book-share-url"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              分享链接
            </label>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Link2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="book-share-url"
                  type="text"
                  readOnly
                  value={loading ? "正在生成分享链接..." : fullUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={handleCopy}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-300" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copied ? "已复制" : "复制"}</span>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 pt-3">
            {!isPublic ? (
              <button
                type="button"
                disabled={loading || resetting}
                onClick={() => loadShareInfo(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-indigo-600 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${resetting ? "animate-spin" : ""}`}
                />
                <span>{resetting ? "重置中..." : "重置链接（旧链接将失效）"}</span>
              </button>
            ) : (
              <span className="text-[11px] text-slate-400">
                公开链接永久有效
              </span>
            )}

            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {loading && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>完成</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
