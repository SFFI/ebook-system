"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Library,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import {
  VISIBILITY_LABELS,
  VISIBILITY_STYLES,
  formatRating,
} from "@/lib/format";
import type { SeriesSummary } from "@/lib/series";
import type { BookItem } from "@/lib/types";

interface SeriesManagerClientProps {
  initialSeries: SeriesSummary[];
  initialBooks: BookItem[];
}

interface SeriesFormState {
  title: string;
  slug: string;
  publisher: string;
  description: string;
  removeCover: boolean;
}

const EMPTY_FORM: SeriesFormState = {
  title: "",
  slug: "",
  publisher: "",
  description: "",
  removeCover: false,
};

interface ToastState {
  type: "success" | "error";
  message: string;
}

export function SeriesManagerClient({
  initialSeries,
  initialBooks,
}: SeriesManagerClientProps) {
  const [seriesList, setSeriesList] =
    useState<SeriesSummary[]>(initialSeries);
  const [allBooks, setAllBooks] = useState<BookItem[]>(initialBooks);
  const [searchQuery, setSearchQuery] = useState("");
  const [toast, setToast] = useState<ToastState | null>(null);

  // Create / Edit modal state
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingSeries, setEditingSeries] = useState<SeriesSummary | null>(
    null
  );
  const [form, setForm] = useState<SeriesFormState>(EMPTY_FORM);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingForm, setSubmittingForm] = useState(false);

  // Delete modal state
  const [deletingSeries, setDeletingSeries] = useState<SeriesSummary | null>(
    null
  );
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Manage Volumes modal state
  const [managingSeries, setManagingSeries] = useState<SeriesSummary | null>(
    null
  );
  const [volumes, setVolumes] = useState<BookItem[]>([]);
  const [volumeOrderDrafts, setVolumeOrderDrafts] = useState<
    Record<number, string>
  >({});
  const [volumesLoading, setVolumesLoading] = useState(false);
  const [volumeBusyId, setVolumeBusyId] = useState<number | null>(null);
  const [volumeError, setVolumeError] = useState<string | null>(null);
  const [selectedAddIds, setSelectedAddIds] = useState<number[]>([]);
  const [startOrder, setStartOrder] = useState<string>("1");
  const [addBookSearch, setAddBookSearch] = useState("");
  const [addingBook, setAddingBook] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    return () => {
      if (coverPreviewUrl) {
        URL.revokeObjectURL(coverPreviewUrl);
      }
    };
  }, [coverPreviewUrl]);

  const refreshAll = async () => {
    const [seriesRes, booksRes] = await Promise.all([
      fetch("/api/series"),
      fetch("/api/books"),
    ]);
    if (seriesRes.ok) {
      const sData = (await seriesRes.json()) as { series: SeriesSummary[] };
      setSeriesList(sData.series);
    }
    if (booksRes.ok) {
      const bData = (await booksRes.json()) as { books: BookItem[] };
      setAllBooks(bData.books);
    }
  };

  const filteredSeries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return seriesList;
    return seriesList.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q) ||
        (s.publisher ?? "").toLowerCase().includes(q) ||
        (s.description ?? "").toLowerCase().includes(q)
    );
  }, [seriesList, searchQuery]);

  const openCreateModal = () => {
    setEditingSeries(null);
    setForm(EMPTY_FORM);
    setCoverFile(null);
    setCoverPreviewUrl(null);
    setFormError(null);
    setFormModalOpen(true);
  };

  const openEditModal = (s: SeriesSummary) => {
    setEditingSeries(s);
    setForm({
      title: s.title,
      slug: s.slug,
      publisher: s.publisher ?? "",
      description: s.description ?? "",
      removeCover: false,
    });
    setCoverFile(null);
    setCoverPreviewUrl(null);
    setFormError(null);
    setFormModalOpen(true);
  };

  const closeFormModal = () => {
    if (submittingForm) return;
    setFormModalOpen(false);
    setEditingSeries(null);
    if (coverPreviewUrl) {
      URL.revokeObjectURL(coverPreviewUrl);
      setCoverPreviewUrl(null);
    }
  };

  const handleCoverChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setCoverFile(file);
    if (coverPreviewUrl) {
      URL.revokeObjectURL(coverPreviewUrl);
      setCoverPreviewUrl(null);
    }
    if (file) {
      setCoverPreviewUrl(URL.createObjectURL(file));
      setForm((prev) => ({ ...prev, removeCover: false }));
    }
  };

  const handleSaveSeries = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!form.title.trim()) {
      setFormError("丛书名称不能为空");
      return;
    }

    setSubmittingForm(true);
    try {
      let res: Response;
      if (coverFile || (editingSeries && form.removeCover)) {
        const fd = new FormData();
        fd.set("title", form.title.trim());
        if (form.slug.trim()) fd.set("slug", form.slug.trim());
        fd.set("publisher", form.publisher.trim());
        fd.set("description", form.description.trim());
        if (coverFile) fd.set("cover", coverFile);
        if (form.removeCover && !coverFile) fd.set("removeCover", "true");

        res = await fetch(
          editingSeries ? `/api/series/${editingSeries.id}` : "/api/series",
          {
            method: editingSeries ? "PATCH" : "POST",
            body: fd,
          }
        );
      } else {
        const payload = {
          title: form.title.trim(),
          slug: form.slug.trim() || undefined,
          publisher: form.publisher.trim() || null,
          description: form.description.trim() || null,
        };
        res = await fetch(
          editingSeries ? `/api/series/${editingSeries.id}` : "/api/series",
          {
            method: editingSeries ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        );
      }

      const data = (await res.json()) as {
        series?: SeriesSummary;
        error?: string;
      };
      if (!res.ok) {
        setFormError(data.error || "保存丛书失败");
        return;
      }

      await refreshAll();
      setFormModalOpen(false);
      setToast({
        type: "success",
        message: editingSeries
          ? `已更新丛书《${data.series?.title ?? form.title}》`
          : `已创建丛书《${data.series?.title ?? form.title}》`,
      });
    } catch {
      setFormError("网络请求失败，请稍后重试");
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleDeleteSeries = async () => {
    if (!deletingSeries) return;
    setDeleteBusy(true);
    try {
      const res = await fetch(`/api/series/${deletingSeries.id}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setToast({ type: "error", message: data.error || "删除丛书失败" });
        return;
      }
      await refreshAll();
      setDeletingSeries(null);
      setToast({
        type: "success",
        message: `已删除丛书《${deletingSeries.title}》`,
      });
    } catch {
      setToast({ type: "error", message: "网络请求失败，请稍后重试" });
    } finally {
      setDeleteBusy(false);
    }
  };

  const loadSeriesDetail = async (seriesId: number) => {
    setVolumesLoading(true);
    setVolumeError(null);
    try {
      const res = await fetch(`/api/series/${seriesId}`);
      const data = (await res.json()) as {
        series?: SeriesSummary;
        volumes?: BookItem[];
        error?: string;
      };
      if (!res.ok || !data.series || !data.volumes) {
        setVolumeError(data.error || "加载丛书卷册失败");
        return;
      }
      setManagingSeries(data.series);
      setVolumes(data.volumes);
      const drafts: Record<number, string> = {};
      let maxOrder = 0;
      for (const vol of data.volumes) {
        drafts[vol.id] = String(vol.seriesOrder ?? 1);
        if (vol.seriesOrder && vol.seriesOrder > maxOrder) {
          maxOrder = vol.seriesOrder;
        }
      }
      setVolumeOrderDrafts(drafts);
      setStartOrder(String(maxOrder + 1));
      setSelectedAddIds([]);
    } catch {
      setVolumeError("网络请求失败，请稍后重试");
    } finally {
      setVolumesLoading(false);
    }
  };

  const openManageVolumes = (s: SeriesSummary) => {
    setManagingSeries(s);
    setVolumes([]);
    setVolumeOrderDrafts({});
    setSelectedAddIds([]);
    setStartOrder("1");
    setAddBookSearch("");
    setVolumeError(null);
    loadSeriesDetail(s.id);
  };

  const handleUpdateVolumeOrder = async (book: BookItem) => {
    if (!managingSeries) return;
    const raw = volumeOrderDrafts[book.id] ?? String(book.seriesOrder ?? 1);
    const orderNum = Number(raw);
    if (!Number.isInteger(orderNum) || orderNum < 1) {
      setVolumeError("卷序必须为大于等于 1 的整数");
      return;
    }
    setVolumeBusyId(book.id);
    setVolumeError(null);
    try {
      const res = await fetch(`/api/books/${book.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seriesId: managingSeries.id,
          seriesOrder: orderNum,
        }),
      });
      const data = (await res.json()) as { book?: BookItem; error?: string };
      if (!res.ok) {
        setVolumeError(data.error || "更新卷序失败");
        return;
      }
      await Promise.all([loadSeriesDetail(managingSeries.id), refreshAll()]);
      setToast({
        type: "success",
        message: `已将《${book.title}》卷序设为第 ${orderNum} 卷`,
      });
    } catch {
      setVolumeError("网络请求失败，请稍后重试");
    } finally {
      setVolumeBusyId(null);
    }
  };

  const handleRemoveFromSeries = async (book: BookItem) => {
    if (!managingSeries) return;
    setVolumeBusyId(book.id);
    setVolumeError(null);
    try {
      const res = await fetch(`/api/books/${book.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seriesId: null }),
      });
      const data = (await res.json()) as { book?: BookItem; error?: string };
      if (!res.ok) {
        setVolumeError(data.error || "移出丛书失败");
        return;
      }
      await Promise.all([loadSeriesDetail(managingSeries.id), refreshAll()]);
      setToast({
        type: "success",
        message: `已将《${book.title}》移出《${managingSeries.title}》`,
      });
    } catch {
      setVolumeError("网络请求失败，请稍后重试");
    } finally {
      setVolumeBusyId(null);
    }
  };

  const booksById = useMemo(
    () => new Map(allBooks.map((b) => [b.id, b])),
    [allBooks]
  );

  const parsedStartOrder = useMemo(() => {
    const n = Number(startOrder);
    return Number.isInteger(n) && n >= 1 ? n : null;
  }, [startOrder]);

  const toggleSelectBook = (bookId: number) => {
    setSelectedAddIds((prev) =>
      prev.includes(bookId)
        ? prev.filter((id) => id !== bookId)
        : [...prev, bookId]
    );
  };

  const moveSelectedBook = (index: number, delta: -1 | 1) => {
    setSelectedAddIds((prev) => {
      const target = index + delta;
      if (index < 0 || index >= prev.length || target < 0 || target >= prev.length) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
  };

  const handleAddBooksToSeries = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managingSeries) return;
    if (selectedAddIds.length === 0) {
      setVolumeError("请先勾选至少一本要加入丛书的书籍");
      return;
    }
    const baseOrder = Number(startOrder);
    if (!Number.isInteger(baseOrder) || baseOrder < 1) {
      setVolumeError("起始卷序必须为大于等于 1 的整数");
      return;
    }

    setAddingBook(true);
    setVolumeError(null);
    try {
      const payload = {
        items: selectedAddIds.map((bookId, idx) => ({
          bookId,
          seriesOrder: baseOrder + idx,
        })),
      };
      const res = await fetch(`/api/series/${managingSeries.id}/volumes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        updatedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setVolumeError(data.error || "批量加入丛书失败");
        return;
      }
      const count = selectedAddIds.length;
      await Promise.all([loadSeriesDetail(managingSeries.id), refreshAll()]);
      setToast({
        type: "success",
        message: `已按添加顺序将 ${count} 本书籍加入《${managingSeries.title}》（第 ${baseOrder}–${baseOrder + count - 1} 卷）`,
      });
    } catch {
      setVolumeError("网络请求失败，请稍后重试");
    } finally {
      setAddingBook(false);
    }
  };

  const addableBooks = useMemo(() => {
    if (!managingSeries) return [];
    const q = addBookSearch.trim().toLowerCase();
    return allBooks
      .filter((b) => b.seriesId !== managingSeries.id)
      .filter((b) =>
        q
          ? b.title.toLowerCase().includes(q) ||
            b.author.toLowerCase().includes(q)
          : true
      )
      .sort((a, b) => {
        const aUnassigned = a.seriesId === null ? 0 : 1;
        const bUnassigned = b.seriesId === null ? 0 : 1;
        if (aUnassigned !== bUnassigned) return aUnassigned - bUnassigned;
        return b.id - a.id;
      });
  }, [allBooks, managingSeries, addBookSearch]);

  const previewCoverSrc =
    coverPreviewUrl || (editingSeries && !form.removeCover ? editingSeries.coverUrl : null);

  return (
    <div className="space-y-5">
      {toast && (
        <div
          role="status"
          className={`fixed right-5 top-20 z-50 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${
            toast.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="关闭提示"
            className="ml-2 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            丛书管理
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            共 {seriesList.length} 套丛书，支持独立封面上传与卷册编排
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          <span>新建丛书</span>
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索丛书名称、slug 或出版社..."
            aria-label="搜索丛书"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>
      </div>

      {filteredSeries.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center shadow-2xs">
          <Library className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-slate-700">
            {seriesList.length === 0 ? "暂无丛书" : "没有匹配的丛书"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {seriesList.length === 0
              ? "点击「新建丛书」创建您的第一套系列丛书"
              : "请尝试更换搜索关键词"}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {filteredSeries.map((s) => (
            <div
              key={s.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs transition hover:border-indigo-200 hover:shadow-md"
            >
              <div className="flex items-start gap-4">
                <div
                  className="h-36 w-24 shrink-0 overflow-hidden rounded-lg"
                  style={{ width: "6rem" }}
                >
                  <CoverArt
                    title={s.title}
                    author={s.publisher ?? "丛书系列"}
                    coverUrl={s.coverUrl}
                    seed={`series-${s.id}`}
                    titleLines={1}
                    className="h-full w-full rounded-lg"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3
                    title={s.title}
                    className="line-clamp-2 break-all text-base font-bold text-slate-900"
                  >
                    {s.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      title={s.slug}
                      className="max-w-[160px] truncate rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-500"
                    >
                      {s.slug}
                    </span>
                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                      {s.bookCount === s.totalBookCount
                        ? `共 ${s.totalBookCount} 卷`
                        : `可见 ${s.bookCount} / 总计 ${s.totalBookCount} 卷`}
                    </span>
                  </div>
                  {s.publisher && (
                    <div
                      title={s.publisher}
                      className="truncate text-xs text-slate-500"
                    >
                      出版社：{s.publisher}
                    </div>
                  )}
                  <p className="line-clamp-3 break-words text-xs leading-relaxed text-slate-600">
                    {s.description || "暂无丛书简介"}
                  </p>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3.5">
                <button
                  type="button"
                  onClick={() => openManageVolumes(s)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  <Library className="h-3.5 w-3.5" />
                  <span>管理卷册</span>
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEditModal(s)}
                    aria-label={`编辑丛书：${s.title}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>编辑</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingSeries(s)}
                    aria-label={`删除丛书：${s.title}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>删除</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Series Modal */}
      {formModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={editingSeries ? "编辑丛书" : "新建丛书"}
        >
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-bold text-slate-900">
                {editingSeries ? `编辑丛书：${editingSeries.title}` : "新建丛书"}
              </h3>
              <button
                type="button"
                onClick={closeFormModal}
                disabled={submittingForm}
                aria-label="关闭弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveSeries}
              className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
            >
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  {formError}
                </div>
              )}

              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <CoverArt
                  title={form.title || "丛书封面"}
                  author={form.publisher || "系列丛书"}
                  coverUrl={previewCoverSrc}
                  className="h-32 w-24 shrink-0 rounded-lg self-center sm:self-start"
                />
                <div className="flex-1 space-y-2">
                  <label
                    htmlFor="series-cover-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    上传丛书封面图（可选）
                  </label>
                  <input
                    id="series-cover-input"
                    type="file"
                    accept="image/*"
                    onChange={handleCoverChange}
                    className="block w-full rounded-lg border border-slate-200 bg-white text-xs text-slate-700 file:mr-3 file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
                  />
                  {editingSeries?.coverUrl && (
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={form.removeCover}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            removeCover: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                      />
                      <span>移除当前封面</span>
                    </label>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="series-title"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  丛书名称 *
                </label>
                <input
                  id="series-title"
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, title: e.target.value }))
                  }
                  placeholder="例如：三体典藏系列"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="series-slug"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Slug（留空自动生成）
                  </label>
                  <input
                    id="series-slug"
                    type="text"
                    value={form.slug}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, slug: e.target.value }))
                    }
                    placeholder="three-body-series"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="series-publisher"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    出版社
                  </label>
                  <input
                    id="series-publisher"
                    type="text"
                    value={form.publisher}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        publisher: e.target.value,
                      }))
                    }
                    placeholder="例如：重庆出版社"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="series-description"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  丛书简介
                </label>
                <textarea
                  id="series-description"
                  rows={3}
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  placeholder="介绍该丛书系列的定位与收录内容..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={closeFormModal}
                  disabled={submittingForm}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submittingForm}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Upload className="h-4 w-4" />
                  <span>{submittingForm ? "保存中..." : "保存丛书"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Volumes Modal */}
      {managingSeries && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`管理卷册：${managingSeries.title}`}
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  管理卷册：{managingSeries.title}
                </h3>
                <p className="text-xs text-slate-500">
                  共 {volumes.length} 卷，可调整卷序、移出或加入其他书籍
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManagingSeries(null)}
                aria-label="关闭卷册管理弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {volumeError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  {volumeError}
                </div>
              )}

              {/* Current Volumes */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  当前丛书卷册（按卷序排列）
                </h4>
                {volumesLoading ? (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 py-10 text-center text-sm text-slate-400">
                    正在加载卷册列表...
                  </div>
                ) : volumes.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 py-8 text-center text-xs text-slate-500">
                    该丛书暂无卷册，请在下方选择书籍加入本丛书
                  </div>
                ) : (
                  <div className="space-y-2">
                    {volumes.map((vol) => {
                      const busy = volumeBusyId === vol.id;
                      return (
                        <div
                          key={vol.id}
                          className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <CoverArt
                              title={vol.title}
                              author={vol.author}
                              coverUrl={vol.coverUrl}
                              seed={vol.id}
                              className="h-14 w-10 shrink-0 rounded"
                            />
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-slate-900">
                                第 {vol.seriesOrder ?? "—"} 卷 · {vol.title}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span>{vol.author}</span>
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                  {vol.format}
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${VISIBILITY_STYLES[vol.visibility]}`}
                                >
                                  {VISIBILITY_LABELS[vol.visibility]}
                                </span>
                                {vol.rating !== null && (
                                  <span className="text-amber-700">
                                    ★ {formatRating(vol.rating)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <label className="flex items-center gap-1.5 text-xs text-slate-600">
                              <span>卷序</span>
                              <input
                                type="number"
                                min="1"
                                step="1"
                                aria-label={`《${vol.title}》卷序`}
                                value={
                                  volumeOrderDrafts[vol.id] ??
                                  String(vol.seriesOrder ?? 1)
                                }
                                onChange={(e) =>
                                  setVolumeOrderDrafts((prev) => ({
                                    ...prev,
                                    [vol.id]: e.target.value,
                                  }))
                                }
                                className="w-16 rounded-md border border-slate-200 px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                              />
                            </label>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleUpdateVolumeOrder(vol)}
                              className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                            >
                              {busy ? "保存中..." : "保存卷序"}
                            </button>
                            <Link
                              href={`/read/${vol.publicId}`}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>阅读</span>
                            </Link>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRemoveFromSeries(vol)}
                              className="rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                            >
                              移出丛书
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Add Books to Series (Multi-Select by Click Order) */}
              <form
                onSubmit={handleAddBooksToSeries}
                className="space-y-3.5 rounded-xl border border-slate-200 bg-slate-50/80 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      多选添加书籍（按勾选顺序自动确定卷序）
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      依次勾选书籍，系统将按勾选先后顺序从「起始卷序」开始递增编号
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label
                      htmlFor="add-book-start-order"
                      className="text-[11px] font-medium text-slate-600"
                    >
                      起始卷序
                    </label>
                    <input
                      id="add-book-start-order"
                      type="number"
                      min="1"
                      step="1"
                      value={startOrder}
                      onChange={(e) => setStartOrder(e.target.value)}
                      className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={addBookSearch}
                      onChange={(e) => setAddBookSearch(e.target.value)}
                      placeholder="搜索可加入丛书的书籍（输入书名或作者）..."
                      aria-label="筛选可加入丛书的书籍"
                      className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedAddIds((prev) => {
                        const existing = new Set(prev);
                        const next = [...prev];
                        for (const b of addableBooks) {
                          if (!existing.has(b.id)) {
                            existing.add(b.id);
                            next.push(b.id);
                          }
                        }
                        return next;
                      })
                    }
                    disabled={addableBooks.length === 0}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    全选当前结果
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedAddIds([])}
                    disabled={selectedAddIds.length === 0}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    清空已选 ({selectedAddIds.length})
                  </button>
                </div>

                {selectedAddIds.length > 0 && (
                  <div className="space-y-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 p-2.5">
                    <div className="text-[11px] font-semibold text-indigo-900">
                      已选顺序预览（{selectedAddIds.length} 本，可微调顺序或取消）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedAddIds.map((bookId, idx) => {
                        const book = booksById.get(bookId);
                        if (!book) return null;
                        const volNum =
                          parsedStartOrder !== null
                            ? parsedStartOrder + idx
                            : idx + 1;
                        return (
                          <span
                            key={bookId}
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] text-slate-700 shadow-2xs"
                          >
                            <span className="font-semibold text-indigo-700">
                              第{volNum}卷
                            </span>
                            <span className="max-w-[140px] truncate">
                              {book.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => moveSelectedBook(idx, -1)}
                              disabled={idx === 0}
                              aria-label={`上移《${book.title}》`}
                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                            >
                              <ArrowUp className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveSelectedBook(idx, 1)}
                              disabled={idx === selectedAddIds.length - 1}
                              aria-label={`下移《${book.title}》`}
                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                            >
                              <ArrowDown className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleSelectBook(bookId)}
                              aria-label={`取消选择《${book.title}》`}
                              className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 bg-white p-2">
                  {addableBooks.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      暂无可添加的其他书籍
                    </p>
                  ) : (
                    addableBooks.map((b) => {
                      const orderIdx = selectedAddIds.indexOf(b.id);
                      const checked = orderIdx !== -1;
                      const pendingOrder =
                        checked && parsedStartOrder !== null
                          ? parsedStartOrder + orderIdx
                          : null;
                      return (
                        <label
                          key={b.id}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-xs transition ${
                            checked
                              ? "border-indigo-300 bg-indigo-50/70 text-indigo-950"
                              : "border-transparent hover:border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectBook(b.id)}
                            aria-label={`选择加入丛书：${b.title}`}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <CoverArt
                            title={b.title}
                            author={b.author}
                            coverUrl={b.coverUrl}
                            seed={b.id}
                            className="h-9 w-7 shrink-0 rounded"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium text-slate-900">
                              {b.title}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                              <span>{b.author}</span>
                              <span>{b.format}</span>
                              {b.seriesId !== null && (
                                <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">
                                  原丛书：{b.seriesTitle}
                                </span>
                              )}
                            </div>
                          </div>
                          {checked && pendingOrder !== null && (
                            <span className="shrink-0 rounded-full bg-indigo-600 px-2 py-0.5 text-[11px] font-semibold text-white">
                              第 {pendingOrder} 卷
                            </span>
                          )}
                        </label>
                      );
                    })
                  )}
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-slate-500">
                    {selectedAddIds.length > 0 && parsedStartOrder !== null
                      ? `将按勾选顺序设置为第 ${parsedStartOrder}–${parsedStartOrder + selectedAddIds.length - 1} 卷`
                      : "勾选书籍后按添加顺序自动编号卷序"}
                  </span>
                  <button
                    type="submit"
                    disabled={addingBook || selectedAddIds.length === 0}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {addingBook
                      ? "批量加入中..."
                      : `加入本丛书（已选 ${selectedAddIds.length} 本）`}
                  </button>
                </div>
              </form>
            </div>

            <div className="flex justify-end border-t border-slate-200 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setManagingSeries(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                完成
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Series Confirmation */}
      {deletingSeries && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除丛书"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">
              确认删除丛书《{deletingSeries.title}》？
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              删除后，丛书下的 {deletingSeries.totalBookCount}{" "}
              本书籍不会被删除，仅会解除与该丛书的绑定关系（卷序置空）。
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingSeries(null)}
                disabled={deleteBusy}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleDeleteSeries}
                disabled={deleteBusy}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deleteBusy ? "删除中..." : "确认删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
