"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Edit3,
  FileText,
  Folder,
  Globe,
  Hash,
  Layers,
  Lock,
  Plus,
  Share2,
  Star,
  Trash2,
  User,
  Building2,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { BookShareModal } from "@/components/BookShareModal";
import {
  READ_STATUS_LABELS,
  READ_STATUS_STYLES,
  NOTE_COLOR_STYLES,
  NOTE_TYPE_LABELS,
  SHELF_STATUS_LABELS,
} from "@/lib/format";
import { formatDate, formatFileSize, formatRating } from "@/lib/format";
import { SHELF_STATUSES } from "@/lib/types";
import type { BookItem, ReadingNoteItem, ShelfStatus } from "@/lib/types";

interface BookDetailClientProps {
  initialBook: BookItem;
  seriesVolumes: BookItem[];
  notes: ReadingNoteItem[];
  isAdmin: boolean;
  isAuthenticated?: boolean;
}

function buildNoteJumpHref(bookPublicId: string, note: ReadingNoteItem): string {
  const params = new URLSearchParams();
  if (typeof note.location.chapterIndex === "number") {
    params.set("ch", String(note.location.chapterIndex));
  }
  if (typeof note.location.pageNumber === "number") {
    params.set("page", String(note.location.pageNumber));
  }
  const qs = params.toString();
  return qs ? `/read/${bookPublicId}?${qs}` : `/read/${bookPublicId}`;
}

function formatNoteLocation(note: ReadingNoteItem): string {
  if (typeof note.location.pageNumber === "number") {
    return `第 ${note.location.pageNumber} 页`;
  }
  if (note.location.lastChapterTitle) {
    return note.location.lastChapterTitle;
  }
  if (typeof note.location.chapterIndex === "number") {
    return `第 ${note.location.chapterIndex + 1} 章`;
  }
  return "全书";
}

export function BookDetailClient({
  initialBook,
  seriesVolumes,
  notes,
  isAdmin,
  isAuthenticated = true,
}: BookDetailClientProps) {
  const [book, setBook] = useState<BookItem>(initialBook);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const progress = Math.round(book.progressPercent ?? 0);
  const isOnShelf = Boolean(book.isOnShelf);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  }

  async function handleAddShelf() {
    setBusy(true);
    try {
      const res = await fetch("/api/shelf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookId: book.id, status: "WANT_TO_READ" }),
      });
      if (res.ok) {
        const data = (await res.json()) as { item?: { status?: ShelfStatus } };
        setBook((prev) => ({
          ...prev,
          isOnShelf: true,
          shelfStatus: data.item?.status ?? "WANT_TO_READ",
        }));
        showToast("已加入我的书架");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleChangeShelfStatus(nextStatus: ShelfStatus) {
    setBusy(true);
    try {
      const res = await fetch(`/api/shelf/${book.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        setBook((prev) => ({
          ...prev,
          isOnShelf: true,
          shelfStatus: nextStatus,
        }));
        showToast(`已更新书架状态为「${SHELF_STATUS_LABELS[nextStatus]}」`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveShelf() {
    setBusy(true);
    try {
      const res = await fetch(`/api/shelf/${book.id}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setBook((prev) => ({
          ...prev,
          isOnShelf: false,
          shelfStatus: null,
        }));
        showToast("已从我的书架移出");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestPublic(action: "request" | "cancel") {
    setBusy(true);
    try {
      const res = await fetch(`/api/books/${book.publicId}/request-public`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as {
        book?: BookItem;
        error?: string;
      };
      if (!res.ok) {
        showToast(data.error || "操作失败");
        return;
      }
      if (data.book) {
        setBook((prev) => ({ ...prev, ...data.book }));
      }
      showToast(
        action === "cancel"
          ? "已撤回公开申请"
          : "已提交公开申请，待管理员审核"
      );
    } catch {
      showToast("网络请求失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/books"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>返回书库</span>
        </Link>
        {toast && (
          <div className="rounded-full bg-slate-900 px-3.5 py-1 text-xs font-medium text-white shadow">
            {toast}
          </div>
        )}
      </div>

      {/* Main Book Metadata Card */}
      <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col gap-8 md:flex-row">
          {/* Cover Column */}
          <div className="mx-auto w-52 shrink-0 sm:w-56 md:mx-0">
            <CoverArt
              title={book.title}
              author={book.author}
              coverUrl={book.coverUrl}
              seed={book.id}
              className="aspect-[3/4] w-full rounded-xl shadow-md"
            />
            {isAuthenticated && progress > 0 && (
              <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-600">阅读进度</span>
                  <span className="font-bold text-indigo-600">{progress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-indigo-600"
                    style={{ width: `${Math.min(100, Math.max(2, progress))}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Details Column */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-slate-900 px-2.5 py-0.5 text-xs font-semibold text-white">
                {book.format}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                  READ_STATUS_STYLES[book.readStatus]
                }`}
              >
                馆藏状态：{READ_STATUS_LABELS[book.readStatus]}
              </span>
              {book.visibility === "PUBLIC" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  <Globe className="h-3 w-3" />
                  <span>公开书籍</span>
                </span>
              ) : book.publishRequestStatus === "PENDING" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                  <Clock className="h-3 w-3" />
                  <span>公开审核中</span>
                </span>
              ) : book.publishRequestStatus === "REJECTED" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                  <Lock className="h-3 w-3" />
                  <span>公开申请未通过</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  <Lock className="h-3 w-3" />
                  <span>非公开 · 仅授权可见</span>
                </span>
              )}
              {book.rating !== null && book.rating !== undefined && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-700">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  <span>{formatRating(book.rating)} 分</span>
                </span>
              )}
              {book.seriesTitle && book.seriesId && (
                <Link
                  href={`/series/${book.seriesId}`}
                  className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>
                    {book.seriesTitle}
                    {book.seriesOrder ? ` · 第${book.seriesOrder}卷` : ""}
                  </span>
                </Link>
              )}
            </div>

            <h1 className="mt-3 font-serif text-2xl font-bold text-slate-900 sm:text-3xl">
              {book.title}
            </h1>
            {book.subtitle && (
              <p className="mt-1 text-sm text-slate-500">{book.subtitle}</p>
            )}

            <p className="mt-2 flex items-center gap-1.5 text-base text-slate-700">
              <User className="h-4 w-4 text-slate-400" />
              <span>{book.author}</span>
            </p>

            {/* Action Bar */}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <Link
                href={`/read/${book.publicId}`}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
              >
                <BookOpen className="h-4 w-4" />
                <span>
                  {isAuthenticated && progress > 0
                    ? `继续阅读 (${progress}%)`
                    : "开始阅读"}
                </span>
              </Link>

              {isAuthenticated &&
                (isOnShelf ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-1.5">
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800">
                      <Check className="h-3.5 w-3.5" />
                      已在书架
                    </span>
                    <select
                      aria-label="修改书架状态"
                      disabled={busy}
                      value={book.shelfStatus ?? "WANT_TO_READ"}
                      onChange={(e) =>
                        handleChangeShelfStatus(e.target.value as ShelfStatus)
                      }
                      className="rounded-md border border-emerald-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    >
                      {SHELF_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {SHELF_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleRemoveShelf}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>移出书架</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleAddShelf}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-60"
                  >
                    <Plus className="h-4 w-4" />
                    <span>{busy ? "处理中..." : "加入书架"}</span>
                  </button>
                ))}

              {isAuthenticated && (
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                >
                  <Share2 className="h-4 w-4" />
                  <span>分享书籍</span>
                </button>
              )}

              {isAuthenticated && book.visibility !== "PUBLIC" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    handleRequestPublic(
                      book.publishRequestStatus === "PENDING"
                        ? "cancel"
                        : "request"
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2.5 text-sm font-medium transition-colors disabled:opacity-60 ${
                    book.publishRequestStatus === "PENDING"
                      ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                      : "border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50"
                  }`}
                >
                  {book.publishRequestStatus === "PENDING"
                    ? "撤回公开申请"
                    : "申请公开到书库"}
                </button>
              )}

              {isAdmin && (
                <Link
                  href={`/admin/books?edit=${book.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-sm font-medium text-indigo-700 hover:bg-indigo-100"
                >
                  <Edit3 className="h-4 w-4" />
                  <span>编辑书籍</span>
                </Link>
              )}
            </div>

            {/* Metadata Grid */}
            <dl className="mt-6 grid grid-cols-1 gap-x-6 gap-y-3 border-t border-slate-100 pt-6 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <div className="flex items-start gap-2">
                <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <dt className="text-xs text-slate-400">出版社</dt>
                  <dd className="font-medium text-slate-800">
                    {book.publisher || "—"}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Calendar className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <dt className="text-xs text-slate-400">出版日期</dt>
                  <dd className="font-medium text-slate-800">
                    {formatDate(book.publishDate)}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Hash className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <dt className="text-xs text-slate-400">ISBN</dt>
                  <dd className="font-medium text-slate-800">
                    {book.isbn || "—"}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Folder className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <dt className="text-xs text-slate-400">所属分类</dt>
                  <dd className="font-medium text-slate-800">
                    {book.categoryName || "未分类"}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <dt className="text-xs text-slate-400">文件格式 / 大小</dt>
                  <dd className="font-medium text-slate-800">
                    {book.format} · {formatFileSize(book.fileSize)}
                  </dd>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Layers className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <dt className="text-xs text-slate-400">所属丛书</dt>
                  <dd className="font-medium text-slate-800">
                    {book.seriesTitle
                      ? `${book.seriesTitle}${book.seriesOrder ? ` · 第${book.seriesOrder}卷` : ""}`
                      : "独立作品"}
                  </dd>
                </div>
              </div>
            </dl>

            {/* Tags */}
            {book.tags.length > 0 && (
              <div className="mt-5 flex flex-wrap items-center gap-1.5">
                {book.tags.map((tag) => (
                  <Link
                    key={tag}
                    href={`/books?tag=${encodeURIComponent(tag)}`}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-0.5 text-xs font-medium text-slate-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
                  >
                    #{tag}
                  </Link>
                ))}
              </div>
            )}

            {/* Summary */}
            <div className="mt-6 border-t border-slate-100 pt-5">
              <h2 className="text-sm font-semibold text-slate-900">内容简介</h2>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-600">
                {book.summary || "暂无简介"}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Series Sibling Volumes */}
      {book.seriesId && seriesVolumes.length > 1 && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-serif text-lg font-bold text-slate-900">
                同丛书卷册（{book.seriesTitle}）
              </h2>
              <p className="text-xs text-slate-500">
                当前账号可阅读该系列共 {seriesVolumes.length} 卷
              </p>
            </div>
            <Link
              href={`/series/${book.seriesId}`}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
            >
              查看丛书详情 →
            </Link>
          </div>

          <div className="divide-y divide-slate-100">
            {seriesVolumes.map((vol, idx) => {
              const isCurrent = vol.id === book.id;
              const volNum = vol.seriesOrder ?? idx + 1;
              const volProgress = Math.round(vol.progressPercent ?? 0);
              return (
                <div
                  key={vol.id}
                  className={`flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between ${
                    isCurrent ? "rounded-lg bg-indigo-50/50 px-3" : ""
                  }`}
                >
                  <div className="flex items-center gap-3.5">
                    <div className="w-11 shrink-0">
                      <CoverArt
                        title={vol.title}
                        author={vol.author}
                        coverUrl={vol.coverUrl}
                        seed={vol.id}
                        className="aspect-[3/4] w-full"
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                          第{volNum}卷
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          {vol.format}
                        </span>
                        {isCurrent && (
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-white">
                            当前卷
                          </span>
                        )}
                      </div>
                      <Link
                        href={`/books/${vol.publicId}`}
                        className="mt-1 block truncate font-serif text-sm font-bold text-slate-900 hover:text-indigo-700"
                      >
                        {vol.title}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {vol.author}
                        {vol.rating ? ` · 评分 ${formatRating(vol.rating)}` : ""}
                        {isAuthenticated && volProgress > 0 ? ` · 已读 ${volProgress}%` : ""}
                      </p>
                    </div>
                  </div>
                  <Link
                    href={`/read/${vol.publicId}`}
                    className="inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>{isAuthenticated && volProgress > 0 ? "继续阅读" : "阅读"}</span>
                  </Link>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Personal Notes for This Book (Authenticated Users Only) */}
      {isAuthenticated && (
        <section className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <BookMarked className="h-5 w-5 text-indigo-600" />
              <h2 className="font-serif text-lg font-bold text-slate-900">
                本书书签与笔记（{notes.length}）
              </h2>
            </div>
            <Link
              href={`/read/${book.publicId}`}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
            >
              进入阅读页记笔记 →
            </Link>
          </div>

          {notes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-8 text-center text-sm text-slate-500">
              尚未为本书添加书签或笔记，在阅读页点击「添加书签」或「新增笔记」即可记录灵感。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {notes.map((note) => {
                const colorStyle = NOTE_COLOR_STYLES[note.color];
                return (
                  <div
                    key={note.id}
                    className={`rounded-xl border p-4 ${colorStyle.bg} ${colorStyle.border}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${colorStyle.dot}`}
                        />
                        <span className="rounded bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {NOTE_TYPE_LABELS[note.type]}
                        </span>
                        <span className="text-xs text-slate-500">
                          {formatNoteLocation(note)}
                        </span>
                      </div>
                      <Link
                        href={buildNoteJumpHref(book.publicId, note)}
                        className="text-xs font-medium text-indigo-700 hover:underline"
                      >
                        跳转阅读 →
                      </Link>
                    </div>
                    {note.selectedText && (
                      <blockquote className="mt-2.5 border-l-2 border-slate-400/60 pl-2.5 text-xs italic text-slate-600">
                        “{note.selectedText}”
                      </blockquote>
                    )}
                    <p className="mt-2 whitespace-pre-line text-sm text-slate-800">
                      {note.content}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
      {shareOpen && (
        <BookShareModal book={book} onClose={() => setShareOpen(false)} />
      )}
    </div>
  );
}
