"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  Bookmark,
  Calendar,
  Clock,
  Globe,
  Info,
  Lock,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { MetadataLookupPanel } from "@/components/MetadataLookupPanel";
import type { ExternalBookMetadata } from "@/lib/book-metadata";
import {
  FORMAT_LABELS,
  SHELF_STATUS_LABELS,
  SHELF_STATUS_STYLES,
  VISIBILITY_LABELS,
  formatDate,
  formatFileSize,
} from "@/lib/format";
import { SHELF_STATUSES } from "@/lib/types";
import type {
  BookFormat,
  BookVisibility,
  PublishRequestStatus,
  ShelfStatus,
} from "@/lib/types";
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

function inferFormatFromName(filename: string): BookFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".epub")) return "EPUB";
  if (lower.endsWith(".txt")) return "TXT";
  if (lower.endsWith(".pdf")) return "PDF";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "MD";
  if (lower.endsWith(".mobi") || lower.endsWith(".prc")) return "MOBI";
  if (lower.endsWith(".azw3")) return "AZW3";
  return null;
}

interface DuplicateNotice {
  bookId: number;
  title: string;
  author: string;
  visibility: BookVisibility;
  publishRequestStatus: PublishRequestStatus;
  alreadyAccessible: boolean;
}

interface ParsePreviewResponse {
  format: BookFormat;
  title: string;
  author: string;
  publisher: string;
  publishDate: string;
  isbn: string;
  summary: string;
  hasEmbeddedCover: boolean;
  fileHash: string;
  duplicate: DuplicateNotice | null;
}

export function ShelfManagerClient({ initialItems }: ShelfManagerClientProps) {
  const [items, setItems] = useState<ShelfBookItem[]>(initialItems);
  const [activeTab, setActiveTab] = useState<TabFilter>("ALL");
  const [busyBookId, setBusyBookId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Upload modal state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [detectedFormat, setDetectedFormat] = useState<BookFormat | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [parsingFile, setParsingFile] = useState(false);
  const [duplicateInfo, setDuplicateInfo] = useState<DuplicateNotice | null>(
    null
  );
  const [uploadForm, setUploadForm] = useState({
    title: "",
    author: "",
    publisher: "",
    publishDate: "",
    isbn: "",
    tags: "",
    summary: "",
    requestPublic: false,
  });
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const previewReqIdRef = useRef(0);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4200);
  }

  async function refreshShelf() {
    const res = await fetch("/api/shelf");
    if (!res.ok) return;
    const data = (await res.json()) as { items?: ShelfBookItem[] };
    if (Array.isArray(data.items)) {
      setItems(data.items);
    }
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

  async function handlePublicAction(
    bookId: number,
    bookPublicId: string,
    action: "request" | "cancel"
  ) {
    setBusyBookId(bookId);
    try {
      const res = await fetch(`/api/books/${bookPublicId}/request-public`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as {
        book?: ShelfBookItem;
        error?: string;
      };
      if (!res.ok) {
        showToast(data.error || "操作失败");
        return;
      }
      await refreshShelf();
      showToast(
        action === "cancel"
          ? "已撤回公开申请"
          : "已提交公开申请，待管理员审核"
      );
    } catch {
      showToast("网络请求失败，请稍后重试");
    } finally {
      setBusyBookId(null);
    }
  }

  function openUploadModal() {
    previewReqIdRef.current += 1;
    setUploadFile(null);
    setDetectedFormat(null);
    setCoverFile(null);
    setParsingFile(false);
    setDuplicateInfo(null);
    setUploadForm({
      title: "",
      author: "",
      publisher: "",
      publishDate: "",
      isbn: "",
      tags: "",
      summary: "",
      requestPublic: false,
    });
    setUploadError(null);
    setUploadOpen(true);
  }

  async function handleFileSelect(file: File | null) {
    const reqId = ++previewReqIdRef.current;
    setUploadError(null);
    setDuplicateInfo(null);
    setUploadFile(file);
    setCoverFile(null);

    if (!file) {
      setDetectedFormat(null);
      setParsingFile(false);
      return;
    }

    const guessed = inferFormatFromName(file.name);
    setDetectedFormat(guessed);

    if (!guessed) {
      setUploadError("不支持的电子书格式，请上传 .epub、.txt、.pdf、.md、.mobi 或 .azw3 文件");
      setParsingFile(false);
      return;
    }

    setParsingFile(true);
    const fd = new FormData();
    fd.set("file", file);
    try {
      const res = await fetch("/api/shelf/parse-preview", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as ParsePreviewResponse & {
        error?: string;
      };
      if (reqId !== previewReqIdRef.current) return;
      if (!res.ok) {
        setUploadError(data.error || "解析电子书元数据失败");
        return;
      }
      setDetectedFormat(data.format);
      setDuplicateInfo(data.duplicate ?? null);
      setUploadForm((prev) => ({
        ...prev,
        title: prev.title.trim() ? prev.title : data.title || "",
        author: prev.author.trim() ? prev.author : data.author || "",
        summary: prev.summary.trim() ? prev.summary : data.summary || "",
      }));
    } catch {
      if (reqId !== previewReqIdRef.current) return;
      setUploadError("文件解析请求失败，请确认文件是否完整");
    } finally {
      if (reqId === previewReqIdRef.current) {
        setParsingFile(false);
      }
    }
  }

  async function handleApplyExternalMetadata(
    meta: ExternalBookMetadata,
    downloadedCoverUrl: string | null
  ) {
    setUploadForm((prev) => ({
      ...prev,
      title: meta.title || prev.title,
      author: meta.author || prev.author,
      publisher: meta.publisher ?? prev.publisher,
      publishDate: meta.publishDate ?? prev.publishDate,
      isbn: meta.isbn ?? prev.isbn,
      summary: meta.summary ?? prev.summary,
    }));
    if (downloadedCoverUrl) {
      try {
        const res = await fetch(downloadedCoverUrl);
        if (res.ok) {
          const blob = await res.blob();
          const ext = downloadedCoverUrl.split(".").pop()?.toLowerCase() || "jpg";
          setCoverFile(
            new File([blob], `fetched-cover.${ext}`, {
              type: blob.type || "image/jpeg",
            })
          );
        }
      } catch {
        // ignore cover fetch failure
      }
    }
  }

  async function handleUploadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadFile) {
      setUploadError("请先选择需要上传的电子书文件");
      return;
    }
    setUploadError(null);
    setUploading(true);
    try {
      const fd = new FormData();
      fd.set("file", uploadFile);
      if (uploadForm.title.trim()) fd.set("title", uploadForm.title.trim());
      if (uploadForm.author.trim()) fd.set("author", uploadForm.author.trim());
      if (uploadForm.publisher.trim()) fd.set("publisher", uploadForm.publisher.trim());
      if (uploadForm.publishDate.trim()) fd.set("publishDate", uploadForm.publishDate.trim());
      if (uploadForm.isbn.trim()) fd.set("isbn", uploadForm.isbn.trim());
      if (uploadForm.tags.trim()) fd.set("tags", uploadForm.tags.trim());
      if (uploadForm.summary.trim()) fd.set("summary", uploadForm.summary.trim());
      fd.set("requestPublic", uploadForm.requestPublic ? "true" : "false");
      if (coverFile) fd.set("cover", coverFile);

      const res = await fetch("/api/shelf/upload", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as {
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setUploadError(data.error || "上传失败，请稍后重试");
        return;
      }
      await refreshShelf();
      setUploadOpen(false);
      showToast(data.message || "书籍上传成功");
    } catch {
      setUploadError("网络请求失败，请稍后重试");
    } finally {
      setUploading(false);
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            我的书架
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            管理您的收藏书目、上传个人电子书、调整阅读分类状态并随时继续上次阅读进度
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={openUploadModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>上传书籍</span>
          </button>
        </div>
      </div>

      {toast && (
        <div
          role="status"
          className="fixed bottom-6 right-6 z-50 max-w-md rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}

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
            前往书库浏览授权书目，或直接上传您自己的电子书到书架。
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={openUploadModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>上传书籍到书架</span>
            </button>
            <Link
              href="/books"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
            >
              <span>前往书库选书</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleItems.map((item) => {
            const progress = Math.round(item.progressPercent ?? 0);
            const isBusy = busyBookId === item.id;
            const pubStatus = item.publishRequestStatus ?? "NONE";
            const isPendingPublic = pubStatus === "PENDING";
            const isRejectedPublic = pubStatus === "REJECTED";

            return (
              <article
                key={item.id}
                className="flex flex-col gap-4 rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm transition-shadow hover:shadow-md sm:flex-row sm:items-center sm:p-5"
              >
                <div className="w-20 shrink-0 self-start">
                  <Link href={`/books/${item.publicId}`}>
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
                    {item.visibility === "PUBLIC" ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                        <Globe className="h-3 w-3" />
                        <span>已公开</span>
                      </span>
                    ) : isPendingPublic ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                        <Clock className="h-3 w-3" />
                        <span>公开审核中</span>
                      </span>
                    ) : isRejectedPublic ? (
                      <span
                        title={item.publishReviewNote || undefined}
                        className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700"
                      >
                        <Lock className="h-3 w-3" />
                        <span>公开未通过</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                        <Lock className="h-3 w-3" />
                        <span>非公开 · 仅授权可见</span>
                      </span>
                    )}
                    {item.seriesTitle && (
                      <span className="truncate text-xs text-indigo-600">
                        {item.seriesTitle}
                        {item.seriesOrder ? ` · 第${item.seriesOrder}卷` : ""}
                      </span>
                    )}
                  </div>

                  <Link
                    href={`/books/${item.publicId}`}
                    className="mt-1.5 block truncate font-serif text-lg font-bold text-slate-900 hover:text-indigo-700"
                  >
                    {item.title}
                  </Link>

                  <p className="mt-0.5 text-sm text-slate-500">
                    {item.author}
                    {item.publisher ? ` · ${item.publisher}` : ""}
                  </p>

                  {isRejectedPublic && item.publishReviewNote && (
                    <p className="mt-1 text-xs text-rose-600">
                      审核备注：{item.publishReviewNote}
                    </p>
                  )}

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
                    href={`/read/${item.publicId}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-700"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>{progress > 0 ? "继续阅读" : "开始阅读"}</span>
                  </Link>

                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    {item.visibility !== "PUBLIC" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handlePublicAction(
                            item.id,
                            item.publicId,
                            isPendingPublic ? "cancel" : "request"
                          )
                        }
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:opacity-60 ${
                          isPendingPublic
                            ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                            : "border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                        }`}
                      >
                        {isPendingPublic ? "撤回公开申请" : "申请公开"}
                      </button>
                    )}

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

      {/* Reader Upload Book Modal */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="上传书籍到我的书架"
        >
          <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  上传书籍到我的书架
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  支持 EPUB / TXT / PDF / MD / MOBI / AZW3，按文件 SHA-256 自动去重
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                disabled={uploading}
                aria-label="关闭上传弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleUploadSubmit}
              className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
            >
              {uploadError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  {uploadError}
                </div>
              )}

              {/* File Picker */}
              <div>
                <label
                  htmlFor="shelf-book-file"
                  className="mb-1.5 block text-xs font-semibold text-slate-700"
                >
                  选择电子书文件 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="shelf-book-file"
                  type="file"
                  accept=".epub,.txt,.pdf,.md,.markdown,.mobi,.prc,.azw3"
                  onChange={(e) => handleFileSelect(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-lg border border-slate-200 bg-white text-xs text-slate-700 file:mr-3 file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
                />
                {uploadFile && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span className="font-medium text-slate-800">
                      {uploadFile.name}
                    </span>
                    <span className="text-slate-400">
                      ({formatFileSize(uploadFile.size)})
                    </span>
                    {detectedFormat && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {FORMAT_LABELS[detectedFormat]}
                      </span>
                    )}
                    {parsingFile && (
                      <span className="text-indigo-600">
                        正在解析元数据与查重...
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Duplicate SHA-256 Match Notice */}
              {duplicateInfo && (
                <div
                  data-testid="shelf-duplicate-notice"
                  className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/80 p-3.5 text-xs text-indigo-900"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                  <div className="space-y-1">
                    <div className="font-semibold">
                      {duplicateInfo.visibility === "PUBLIC"
                        ? `书库中已存在相同文件的公开书籍《${duplicateInfo.title}》`
                        : duplicateInfo.alreadyAccessible
                          ? `您已拥有相同文件的书籍《${duplicateInfo.title}》`
                          : `书库中已存在相同文件的非公开书籍《${duplicateInfo.title}》`}
                    </div>
                    <p className="leading-relaxed text-indigo-800">
                      {duplicateInfo.visibility === "PUBLIC"
                        ? "文件 SHA-256 校验完全一致，提交后将直接添加到您的书架，不会重复存储。"
                        : duplicateInfo.alreadyAccessible
                          ? "文件 SHA-256 校验完全一致，提交后不会重复创建书籍；若勾选申请公开将为您提交审核。"
                          : "文件 SHA-256 校验完全一致，提交后将直接为您新增可见权限并加入书架，不会重复存储。"}
                    </p>
                  </div>
                </div>
              )}

              {/* External Metadata Lookup (WeRead / Douban) */}
              {!duplicateInfo && (
                <MetadataLookupPanel
                  compact
                  defaultQuery={uploadForm.title || uploadFile?.name.replace(/\.[^.]+$/, "") || ""}
                  onApply={handleApplyExternalMetadata}
                />
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="shelf-book-title"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    书名
                  </label>
                  <input
                    id="shelf-book-title"
                    type="text"
                    value={uploadForm.title}
                    onChange={(e) =>
                      setUploadForm((p) => ({ ...p, title: e.target.value }))
                    }
                    placeholder="自动解析，留空则取文件名"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
                <div>
                  <label
                    htmlFor="shelf-book-author"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    作者
                  </label>
                  <input
                    id="shelf-book-author"
                    type="text"
                    value={uploadForm.author}
                    onChange={(e) =>
                      setUploadForm((p) => ({ ...p, author: e.target.value }))
                    }
                    placeholder="自动解析，留空则为未知作者"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="shelf-book-tags"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  标签（可选，逗号分隔）
                </label>
                <input
                  id="shelf-book-tags"
                  type="text"
                  value={uploadForm.tags}
                  onChange={(e) =>
                    setUploadForm((p) => ({ ...p, tags: e.target.value }))
                  }
                  placeholder="例如：科幻, 个人藏书"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="shelf-book-summary"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  简介（可选）
                </label>
                <textarea
                  id="shelf-book-summary"
                  rows={3}
                  value={uploadForm.summary}
                  onChange={(e) =>
                    setUploadForm((p) => ({ ...p, summary: e.target.value }))
                  }
                  placeholder="简要介绍这本电子书的内容..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="shelf-book-cover"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  自定义封面图（可选）
                </label>
                <input
                  id="shelf-book-cover"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={(e) => setCoverFile(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-lg border border-slate-200 bg-white text-xs text-slate-700 file:mr-3 file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
                />
              </div>

              {/* Public Request Option */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={uploadForm.requestPublic}
                    onChange={(e) =>
                      setUploadForm((p) => ({
                        ...p,
                        requestPublic: e.target.checked,
                      }))
                    }
                    aria-label="申请公开到书库（需管理员审核）"
                    className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-slate-800">
                      申请公开到书库（需管理员审核）
                    </div>
                    <p className="mt-0.5 leading-relaxed text-slate-500">
                      未勾选时仅自己可见；勾选后默认仍保持非公开，待管理员审核通过后才会向全体读者公开。
                    </p>
                  </div>
                </label>
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  disabled={uploading}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={uploading || parsingFile || !uploadFile}
                  className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {uploading ? "上传处理中..." : "确认上传"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
