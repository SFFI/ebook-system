"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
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
  const [addBookId, setAddBookId] = useState<string>("");
  const [addOrder, setAddOrder] = useState<string>("1");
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
      setAddOrder(String(maxOrder + 1));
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
    setAddBookId("");
    setAddOrder("1");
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

  const handleAddBookToSeries = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managingSeries) return;
    const targetId = Number(addBookId);
    const orderNum = Number(addOrder);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      setVolumeError("请先选择要加入的书籍");
      return;
    }
    if (!Number.isInteger(orderNum) || orderNum < 1) {
      setVolumeError("卷序必须为大于等于 1 的整数");
      return;
    }

    setAddingBook(true);
    setVolumeError(null);
    try {
      const res = await fetch(`/api/books/${targetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seriesId: managingSeries.id,
          seriesOrder: orderNum,
        }),
      });
      const data = (await res.json()) as { book?: BookItem; error?: string };
      if (!res.ok) {
        setVolumeError(data.error || "加入丛书失败");
        return;
      }
      setAddBookId("");
      await Promise.all([loadSeriesDetail(managingSeries.id), refreshAll()]);
      setToast({
        type: "success",
        message: `已将《${data.book?.title ?? ""}》加入丛书（第 ${orderNum} 卷）`,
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
                <CoverArt
                  title={s.title}
                  author={s.publisher ?? "丛书系列"}
                  coverUrl={s.coverUrl}
                  seed={`series-${s.id}`}
                  className="h-36 w-26 shrink-0 rounded-lg"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <h3 className="line-clamp-2 text-base font-bold text-slate-900">
                    {s.title}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-500">
                      {s.slug}
                    </span>
                    <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                      {s.bookCount === s.totalBookCount
                        ? `共 ${s.totalBookCount} 卷`
                        : `可见 ${s.bookCount} / 总计 ${s.totalBookCount} 卷`}
                    </span>
                  </div>
                  {s.publisher && (
                    <div className="text-xs text-slate-500">
                      出版社：{s.publisher}
                    </div>
                  )}
                  <p className="line-clamp-3 text-xs leading-relaxed text-slate-600">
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
                              href={`/read/${vol.id}`}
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

              {/* Add Book to Series */}
              <form
                onSubmit={handleAddBookToSeries}
                className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4"
              >
                <div className="text-xs font-semibold text-slate-800">
                  添加书籍加入本丛书
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div className="sm:col-span-2">
                    <label
                      htmlFor="add-book-select"
                      className="mb-1 block text-[11px] font-medium text-slate-600"
                    >
                      选择书籍
                    </label>
                    <select
                      id="add-book-select"
                      value={addBookId}
                      onChange={(e) => setAddBookId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="">-- 请选择未归属或其他书籍 --</option>
                      {addableBooks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.seriesId === null
                            ? `[未归丛书] ${b.title} - ${b.author}`
                            : `[原丛书：${b.seriesTitle}] ${b.title}`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="add-book-order"
                      className="mb-1 block text-[11px] font-medium text-slate-600"
                    >
                      设定卷序
                    </label>
                    <input
                      id="add-book-order"
                      type="number"
                      min="1"
                      step="1"
                      value={addOrder}
                      onChange={(e) => setAddOrder(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={addingBook || !addBookId}
                      className="w-full rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {addingBook ? "加入中..." : "加入本丛书"}
                    </button>
                  </div>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={addBookSearch}
                    onChange={(e) => setAddBookSearch(e.target.value)}
                    placeholder="快速筛选下拉书籍（输入书名或作者）..."
                    aria-label="筛选可加入丛书的书籍"
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
                  />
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
