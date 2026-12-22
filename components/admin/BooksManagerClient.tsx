"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  FolderSearch,
  KeyRound,
  Layers,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import { DirectoryImportPanel } from "@/components/admin/DirectoryImportPanel";
import { MetadataLookupPanel } from "@/components/MetadataLookupPanel";
import type { ExternalBookMetadata } from "@/lib/book-metadata";
import { ADMIN_BOOKS_PAGE_SIZE } from "@/lib/pagination";
import {
  FORMAT_LABELS,
  READ_STATUS_LABELS,
  READ_STATUS_STYLES,
  VISIBILITY_LABELS,
  VISIBILITY_STYLES,
  formatDate,
  formatFileSize,
  formatRating,
} from "@/lib/format";
import {
  BOOK_FORMATS,
  BOOK_READ_STATUSES,
  BOOK_VISIBILITIES,
  PUBLISH_REQUEST_STATUSES,
  type BookFormat,
  type BookItem,
  type BookReadStatus,
  type BookVisibility,
  type CategoryTreeNode,
  type PublicUser,
  type PublishRequestStatus,
} from "@/lib/types";
import type { SeriesSummary } from "@/lib/series";

interface HierarchicalCategoryOption {
  id: number;
  label: string;
  depth: number;
}

function flattenCategoryTree(
  nodes: CategoryTreeNode[],
  depth = 0
): HierarchicalCategoryOption[] {
  const result: HierarchicalCategoryOption[] = [];
  for (const node of nodes) {
    const prefix = depth === 0 ? "" : `${"\u3000".repeat(depth - 1)}└ `;
    result.push({
      id: node.id,
      label: `${prefix}${node.name}`,
      depth,
    });
    if (node.children.length > 0) {
      result.push(...flattenCategoryTree(node.children, depth + 1));
    }
  }
  return result;
}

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

interface ToastState {
  type: "success" | "error";
  message: string;
}

interface BookFormState {
  title: string;
  subtitle: string;
  author: string;
  rating: string;
  publisher: string;
  publishDate: string;
  isbn: string;
  format: BookFormat;
  readStatus: BookReadStatus;
  categoryId: string;
  seriesId: string;
  seriesOrder: string;
  tagsInput: string;
  summary: string;
  visibility: BookVisibility;
  allowedUserIds: number[];
  removeCover: boolean;
}

const EMPTY_BOOK_FORM: BookFormState = {
  title: "",
  subtitle: "",
  author: "",
  rating: "",
  publisher: "",
  publishDate: "",
  isbn: "",
  format: "EPUB",
  readStatus: "UNREAD",
  categoryId: "",
  seriesId: "",
  seriesOrder: "",
  tagsInput: "",
  summary: "",
  visibility: "PUBLIC",
  allowedUserIds: [],
  removeCover: false,
};

interface BooksManagerClientProps {
  initialBooks: BookItem[];
  initialTotal: number;
  initialAccessibleTotal: number;
  initialPendingCount: number;
  initialAllTags: string[];
  categories: CategoryTreeNode[];
  seriesList: SeriesSummary[];
  users: PublicUser[];
  initialBookAccessMap: Record<number, number[]>;
  defaultScanDirectory?: string;
  initialFilters?: {
    q?: string;
    format?: string;
    visibility?: string;
    review?: string;
    categoryId?: number | null;
    seriesId?: number | null;
    openCreateModal?: boolean;
  };
}

const REVIEW_STATUS_LABELS: Record<PublishRequestStatus, string> = {
  NONE: "未申请公开",
  PENDING: "待审核公开",
  APPROVED: "审核已通过",
  REJECTED: "公开未通过",
};

export function BooksManagerClient({
  initialBooks,
  initialTotal,
  initialAccessibleTotal,
  initialPendingCount,
  initialAllTags,
  categories,
  seriesList,
  users,
  initialBookAccessMap,
  defaultScanDirectory = "/library/localStore",
  initialFilters,
}: BooksManagerClientProps) {
  const [books, setBooks] = useState<BookItem[]>(initialBooks);
  const [total, setTotal] = useState<number>(initialTotal);
  const [accessibleTotal, setAccessibleTotal] = useState<number>(
    initialAccessibleTotal
  );
  const [page, setPage] = useState<number>(1);
  const [booksLoading, setBooksLoading] = useState<boolean>(false);
  const [pendingReviewCount, setPendingReviewCount] = useState<number>(
    initialPendingCount
  );
  const [allTags, setAllTags] = useState<string[]>(initialAllTags);
  const [bookAccessMap, setBookAccessMap] = useState<Record<number, number[]>>(
    initialBookAccessMap
  );

  const [searchQuery, setSearchQuery] = useState(initialFilters?.q ?? "");
  const [categoryFilter, setCategoryFilter] = useState<string>(
    initialFilters?.categoryId ? String(initialFilters.categoryId) : ""
  );
  const [seriesFilter, setSeriesFilter] = useState<string>(
    initialFilters?.seriesId ? String(initialFilters.seriesId) : ""
  );
  const [formatFilter, setFormatFilter] = useState<string>(
    initialFilters?.format ?? ""
  );
  const [visibilityFilter, setVisibilityFilter] = useState<string>(
    initialFilters?.visibility ?? ""
  );
  const [reviewFilter, setReviewFilter] = useState<string>(
    initialFilters?.review ?? ""
  );
  const [readStatusFilter, setReadStatusFilter] = useState<string>("");
  const [sortBy, setSortBy] = useState<
    "recent" | "rating" | "publishDate" | "title" | "seriesOrder"
  >("recent");

  const [toast, setToast] = useState<ToastState | null>(null);

  // Create / Edit modal state
  const [formModalOpen, setFormModalOpen] = useState<boolean>(
    Boolean(initialFilters?.openCreateModal)
  );
  const [createImportMode, setCreateImportMode] = useState<
    "single" | "directory"
  >("single");
  const [editingBook, setEditingBook] = useState<BookItem | null>(null);
  const [form, setForm] = useState<BookFormState>(EMPTY_BOOK_FORM);
  const [bookFile, setBookFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | null>(null);
  const [parsingBookFile, setParsingBookFile] = useState<boolean>(false);
  const [parsedMetaNotice, setParsedMetaNotice] = useState<string | null>(null);
  const parsePreviewReqIdRef = useRef<number>(0);
  const activeBookFileRef = useRef<File | null>(null);
  const dirtyFieldsForFileRef = useRef<Set<string>>(new Set());
  const markFieldDirty = (field: string) => {
    if (activeBookFileRef.current) dirtyFieldsForFileRef.current.add(field);
  };
  const [readerSearchInForm, setReaderSearchInForm] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingForm, setSubmittingForm] = useState(false);

  // Quick access modal state
  const [accessModalBook, setAccessModalBook] = useState<BookItem | null>(null);
  const [accessVisibility, setAccessVisibility] =
    useState<BookVisibility>("PUBLIC");
  const [accessUserIds, setAccessUserIds] = useState<number[]>([]);
  const [accessUserSearch, setAccessUserSearch] = useState("");
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessSaving, setAccessSaving] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);

  // Delete confirm modal state
  const [deletingBook, setDeletingBook] = useState<BookItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Public request review modal state
  const [reviewTarget, setReviewTarget] = useState<{
    book: BookItem;
    action: "approve" | "reject";
  } | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Multi-select & Batch Edit modal state
  const [selectedBookIds, setSelectedBookIds] = useState<number[]>([]);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchFields, setBatchFields] = useState<{
    author: boolean;
    series: boolean;
    publisher: boolean;
    publishDate: boolean;
    rating: boolean;
    category: boolean;
    readStatus: boolean;
    tags: boolean;
    visibility: boolean;
  }>({
    author: false,
    series: false,
    publisher: false,
    publishDate: false,
    rating: false,
    category: false,
    readStatus: false,
    tags: false,
    visibility: false,
  });
  const [batchValues, setBatchValues] = useState<{
    author: string;
    seriesId: string; // "" means detach from series
    seriesOrderMode: "sequential" | "keep";
    seriesStartOrder: string;
    publisher: string;
    publishDate: string;
    rating: string;
    categoryId: string; // "" means uncategorized
    readStatus: BookReadStatus;
    tagsMode: "append" | "replace" | "clear";
    tagsInput: string;
    visibility: BookVisibility;
    allowedUserIds: number[];
  }>({
    author: "",
    seriesId: "",
    seriesOrderMode: "sequential",
    seriesStartOrder: "1",
    publisher: "",
    publishDate: "",
    rating: "",
    categoryId: "",
    readStatus: "UNREAD",
    tagsMode: "append",
    tagsInput: "",
    visibility: "PUBLIC",
    allowedUserIds: [],
  });

  const categoryOptions = useMemo(
    () => flattenCategoryTree(categories),
    [categories]
  );

  const nonAdminUsers = useMemo(
    () => users.filter((u) => u.role !== "ADMIN"),
    [users]
  );

  const showToast = (type: "success" | "error", message: string) => {
    setToast({ type, message });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (initialFilters) {
      setSearchQuery(initialFilters.q ?? "");
      setFormatFilter(initialFilters.format ?? "");
      setVisibilityFilter(initialFilters.visibility ?? "");
      setCategoryFilter(
        initialFilters.categoryId ? String(initialFilters.categoryId) : ""
      );
    }
  }, [
    initialFilters?.q,
    initialFilters?.format,
    initialFilters?.visibility,
    initialFilters?.categoryId,
  ]);

  useEffect(() => {
    return () => {
      if (coverPreviewUrl) {
        URL.revokeObjectURL(coverPreviewUrl);
      }
    };
  }, [coverPreviewUrl]);

  const loadBooksPage = async (pageToLoad: number) => {
    const params = new URLSearchParams();
    const q = searchQuery.trim();
    if (q) params.set("q", q);
    if (categoryFilter) params.set("categoryId", categoryFilter);
    if (seriesFilter) params.set("seriesId", seriesFilter);
    if (formatFilter) params.set("format", formatFilter);
    if (visibilityFilter) params.set("visibility", visibilityFilter);
    if (readStatusFilter) params.set("readStatus", readStatusFilter);
    if (reviewFilter) params.set("publishRequestStatus", reviewFilter);
    params.set("sort", sortBy);
    params.set("page", String(pageToLoad));
    params.set("pageSize", String(ADMIN_BOOKS_PAGE_SIZE));
    try {
      setBooksLoading(true);
      const res = await fetch(`/api/books?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        books: BookItem[];
        total: number;
        accessibleTotal?: number;
        page?: number;
        allTags?: string[];
      };
      setBooks(data.books);
      setTotal(data.total);
      if (typeof data.accessibleTotal === "number") {
        setAccessibleTotal(data.accessibleTotal);
      }
      if (Array.isArray(data.allTags)) {
        setAllTags(data.allTags);
      }
      if (typeof data.page === "number" && data.page !== pageToLoad) {
        setPage(data.page);
      }
    } catch {
      showToast("error", "书籍列表加载失败，请重试");
    } finally {
      setBooksLoading(false);
    }
  };

  const loadPendingReviewCount = async () => {
    try {
      const res = await fetch(
        "/api/books?publishRequestStatus=PENDING&pageSize=1&sort=recent"
      );
      if (!res.ok) return;
      const data = (await res.json()) as { total?: number };
      if (typeof data.total === "number") {
        setPendingReviewCount(data.total);
      }
    } catch {
      // keep previous count on network failure
    }
  };

  const refreshBooks = async () => {
    await loadBooksPage(page);
    await loadPendingReviewCount();
  };

  const isFirstBooksLoad = useRef(true);
  const tableRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (isFirstBooksLoad.current) {
      isFirstBooksLoad.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void loadBooksPage(page);
      // loadBooksPage closes over the current filter/page state, which is
      // exactly what this effect's deps track.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, 180);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    searchQuery,
    categoryFilter,
    seriesFilter,
    formatFilter,
    visibilityFilter,
    reviewFilter,
    readStatusFilter,
    sortBy,
    page,
  ]);

  // Any filter change restarts from the first page
  useEffect(() => {
    setPage(1);
  }, [
    searchQuery,
    categoryFilter,
    seriesFilter,
    formatFilter,
    visibilityFilter,
    reviewFilter,
    readStatusFilter,
    sortBy,
  ]);

  const totalPages = Math.max(1, Math.ceil(total / ADMIN_BOOKS_PAGE_SIZE));

  const goToPage = (next: number) => {
    const clamped = Math.min(totalPages, Math.max(1, next));
    if (clamped === page) return;
    setPage(clamped);
    tableRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const hasActiveFilters = Boolean(
    searchQuery ||
      categoryFilter ||
      seriesFilter ||
      formatFilter ||
      visibilityFilter ||
      reviewFilter ||
      readStatusFilter
  );

  const resetFilters = () => {
    setSearchQuery("");
    setCategoryFilter("");
    setSeriesFilter("");
    setFormatFilter("");
    setVisibilityFilter("");
    setReviewFilter("");
    setReadStatusFilter("");
    setSortBy("recent");
  };

  const openReviewModal = (
    book: BookItem,
    action: "approve" | "reject"
  ) => {
    setReviewTarget({ book, action });
    setReviewNote("");
    setReviewError(null);
  };

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setReviewError(null);
    setReviewBusy(true);
    try {
      const res = await fetch(
        `/api/admin/books/${reviewTarget.book.id}/review-public`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: reviewTarget.action,
            note: reviewNote.trim() || null,
          }),
        }
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setReviewError(data.error || "审核操作失败");
        return;
      }
      const title = reviewTarget.book.title;
      const act = reviewTarget.action;
      setReviewTarget(null);
      await refreshBooks();
      showToast(
        "success",
        act === "approve"
          ? `已审核通过：《${title}》已公开到书库`
          : `已驳回《${title}》的公开申请`
      );
    } catch {
      setReviewError("网络请求失败，请稍后重试");
    } finally {
      setReviewBusy(false);
    }
  };

  const selectedBookIdSet = useMemo(
    () => new Set(selectedBookIds),
    [selectedBookIds]
  );

  const allFilteredSelected =
    books.length > 0 && books.every((b) => selectedBookIdSet.has(b.id));

  const toggleBookSelection = (bookId: number) => {
    setSelectedBookIds((prev) =>
      prev.includes(bookId)
        ? prev.filter((id) => id !== bookId)
        : [...prev, bookId]
    );
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const pageSet = new Set(books.map((b) => b.id));
      setSelectedBookIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedBookIds((prev) => {
        const seen = new Set(prev);
        const next = [...prev];
        for (const b of books) {
          if (!seen.has(b.id)) {
            seen.add(b.id);
            next.push(b.id);
          }
        }
        return next;
      });
    }
  };

  const openBatchEditModal = () => {
    if (selectedBookIds.length === 0) {
      showToast("error", "请先勾选要批量编辑的书籍");
      return;
    }
    setBatchError(null);
    setBatchFields({
      author: false,
      series: false,
      publisher: false,
      publishDate: false,
      rating: false,
      category: false,
      readStatus: false,
      tags: false,
      visibility: false,
    });
    setBatchValues({
      author: "",
      seriesId: "",
      seriesOrderMode: "sequential",
      seriesStartOrder: "1",
      publisher: "",
      publishDate: "",
      rating: "",
      categoryId: "",
      readStatus: "UNREAD",
      tagsMode: "append",
      tagsInput: "",
      visibility: "PUBLIC",
      allowedUserIds: [],
    });
    setBatchModalOpen(true);
  };

  const handleSaveBatchEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBatchError(null);

    const patch: Record<string, unknown> = {
      bookIds: selectedBookIds,
    };

    let enabledCount = 0;

    if (batchFields.author) {
      if (!batchValues.author.trim()) {
        setBatchError("已勾选修改作者，请填写作者名称");
        return;
      }
      patch.author = batchValues.author.trim();
      enabledCount++;
    }

    if (batchFields.series) {
      const targetSeriesId = batchValues.seriesId
        ? Number(batchValues.seriesId)
        : null;
      let startOrder: number | null = null;
      if (targetSeriesId !== null && batchValues.seriesOrderMode === "sequential") {
        const parsedStart = Number(batchValues.seriesStartOrder);
        if (!Number.isInteger(parsedStart) || parsedStart < 1) {
          setBatchError("自动顺延的起始卷序必须为大于等于 1 的整数");
          return;
        }
        startOrder = parsedStart;
      }
      patch.series = {
        seriesId: targetSeriesId,
        startOrder,
        keepExistingOrder:
          targetSeriesId !== null && batchValues.seriesOrderMode === "keep",
      };
      enabledCount++;
    }

    if (batchFields.publisher) {
      patch.publisher = batchValues.publisher.trim() || null;
      enabledCount++;
    }

    if (batchFields.publishDate) {
      patch.publishDate = batchValues.publishDate.trim() || null;
      enabledCount++;
    }

    if (batchFields.rating) {
      const trimmed = batchValues.rating.trim();
      if (trimmed === "") {
        patch.rating = null;
      } else {
        const num = Number(trimmed);
        if (!Number.isFinite(num) || num < 0 || num > 10) {
          setBatchError("评分必须在 0 到 10 之间");
          return;
        }
        patch.rating = num;
      }
      enabledCount++;
    }

    if (batchFields.category) {
      patch.categoryId = batchValues.categoryId
        ? Number(batchValues.categoryId)
        : null;
      enabledCount++;
    }

    if (batchFields.readStatus) {
      patch.readStatus = batchValues.readStatus;
      enabledCount++;
    }

    if (batchFields.tags) {
      const parsedTags =
        batchValues.tagsMode === "clear"
          ? []
          : batchValues.tagsInput
              .split(/[,，、;；]+/)
              .map((t) => t.trim())
              .filter((t) => t.length > 0);
      if (batchValues.tagsMode !== "clear" && parsedTags.length === 0) {
        setBatchError(
          batchValues.tagsMode === "append"
            ? "已勾选追加标签，请输入至少一个标签"
            : "已勾选替换全部标签，请输入标签，或切换为「清空全部标签」"
        );
        return;
      }
      patch.tags = {
        mode: batchValues.tagsMode,
        values: parsedTags,
      };
      enabledCount++;
    }

    if (batchFields.visibility) {
      patch.visibility = batchValues.visibility;
      patch.allowedUserIds =
        batchValues.visibility === "RESTRICTED"
          ? batchValues.allowedUserIds
          : [];
      enabledCount++;
    }

    if (enabledCount === 0) {
      setBatchError("请至少勾选一个需要批量修改的字段");
      return;
    }

    setBatchSaving(true);
    try {
      const res = await fetch("/api/admin/books/batch-update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as {
        updatedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setBatchError(data.error || "批量编辑失败");
        return;
      }
      await refreshBooks();
      setBatchModalOpen(false);
      setSelectedBookIds([]);
      showToast(
        "success",
        `已成功批量更新 ${data.updatedCount ?? selectedBookIds.length} 本书籍`
      );
    } catch {
      setBatchError("网络请求失败，请稍后重试");
    } finally {
      setBatchSaving(false);
    }
  };

  const applyExternalMetadata = async (
    meta: ExternalBookMetadata,
    downloadedCoverUrl: string | null
  ) => {
    setForm((prev) => ({
      ...prev,
      title: meta.title || prev.title,
      subtitle: meta.subtitle ?? prev.subtitle,
      author: meta.author || prev.author,
      publisher: meta.publisher ?? prev.publisher,
      publishDate: meta.publishDate ?? prev.publishDate,
      isbn: meta.isbn ?? prev.isbn,
      rating: meta.rating !== null ? String(meta.rating) : prev.rating,
      summary: meta.summary ?? prev.summary,
      removeCover: downloadedCoverUrl ? false : prev.removeCover,
    }));
    if (downloadedCoverUrl) {
      try {
        const res = await fetch(downloadedCoverUrl);
        if (res.ok) {
          const blob = await res.blob();
          const ext = downloadedCoverUrl.split(".").pop()?.toLowerCase() || "jpg";
          const file = new File([blob], `fetched-cover.${ext}`, {
            type: blob.type || "image/jpeg",
          });
          setCoverFile(file);
          if (coverPreviewUrl) {
            URL.revokeObjectURL(coverPreviewUrl);
          }
          setCoverPreviewUrl(URL.createObjectURL(file));
        }
      } catch {
        // ignore cover fetch failure
      }
    }
  };

  const openCreateModal = (mode: "single" | "directory" = "single") => {
    parsePreviewReqIdRef.current += 1;
    activeBookFileRef.current = null;
    dirtyFieldsForFileRef.current.clear();
    setEditingBook(null);
    setCreateImportMode(mode);
    setForm(EMPTY_BOOK_FORM);
    setBookFile(null);
    setCoverFile(null);
    if (coverPreviewUrl) {
      URL.revokeObjectURL(coverPreviewUrl);
      setCoverPreviewUrl(null);
    }
    setParsingBookFile(false);
    setParsedMetaNotice(null);
    setReaderSearchInForm("");
    setFormError(null);
    setFormModalOpen(true);
  };

  const openEditModal = (book: BookItem) => {
    parsePreviewReqIdRef.current += 1;
    activeBookFileRef.current = null;
    dirtyFieldsForFileRef.current.clear();
    setEditingBook(book);
    setForm({
      title: book.title,
      subtitle: book.subtitle ?? "",
      author: book.author,
      rating: book.rating !== null ? String(book.rating) : "",
      publisher: book.publisher ?? "",
      publishDate: book.publishDate ?? "",
      isbn: book.isbn ?? "",
      format: book.format,
      readStatus: book.readStatus,
      categoryId: book.categoryId !== null ? String(book.categoryId) : "",
      seriesId: book.seriesId !== null ? String(book.seriesId) : "",
      seriesOrder: book.seriesOrder !== null ? String(book.seriesOrder) : "",
      tagsInput: book.tags.join(", "),
      summary: book.summary ?? "",
      visibility: book.visibility,
      allowedUserIds: bookAccessMap[book.id] ?? [],
      removeCover: false,
    });
    setBookFile(null);
    setCoverFile(null);
    setCoverPreviewUrl(null);
    setParsingBookFile(false);
    setParsedMetaNotice(null);
    setReaderSearchInForm("");
    setFormError(null);
    setFormModalOpen(true);

    // Sync latest allowedUserIds asynchronously (GET /api/books/[id] resolves
    // by UUID publicId only — numeric ids always return 404)
    fetch(`/api/books/${book.publicId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { allowedUserIds?: number[] } | null) => {
        if (data && Array.isArray(data.allowedUserIds)) {
          setBookAccessMap((prev) => ({ ...prev, [book.id]: data.allowedUserIds! }));
          setForm((prev) => ({
            ...prev,
            allowedUserIds: data.allowedUserIds!,
          }));
        }
      })
      .catch(() => {
        // keep preloaded map
      });
  };

  const closeFormModal = () => {
    if (submittingForm) return;
    parsePreviewReqIdRef.current += 1;
    activeBookFileRef.current = null;
    dirtyFieldsForFileRef.current.clear();
    setParsingBookFile(false);
    setFormModalOpen(false);
    setEditingBook(null);
    if (coverPreviewUrl) {
      URL.revokeObjectURL(coverPreviewUrl);
      setCoverPreviewUrl(null);
    }
  };

  const handleBookFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    parsePreviewReqIdRef.current += 1;
    activeBookFileRef.current = file;
    dirtyFieldsForFileRef.current.clear();
    setParsingBookFile(false);
    setBookFile(file);
    setParsedMetaNotice(null);
    setFormError(null);

    const inferred = file ? inferFormatFromName(file.name) : null;

    // Clear previous book's metadata immediately whenever file changes or is cleared
    setForm((prev) =>
      editingBook
        ? {
            ...prev,
            title: "",
            subtitle: "",
            author: "",
            rating: "",
            publisher: "",
            publishDate: "",
            isbn: "",
            summary: "",
            format: inferred ?? prev.format,
          }
        : {
            ...EMPTY_BOOK_FORM,
            format: inferred ?? EMPTY_BOOK_FORM.format,
          }
    );

    if (!editingBook) {
      setCoverFile(null);
      if (coverPreviewUrl) {
        URL.revokeObjectURL(coverPreviewUrl);
        setCoverPreviewUrl(null);
      }
    }

    if (!file) return;

    if (file.size > 50 * 1024 * 1024) {
      setParsedMetaNotice("文件较大，保存时将自动提取书籍自带元信息");
      return;
    }

    const reqId = ++parsePreviewReqIdRef.current;
    setParsingBookFile(true);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch("/api/admin/books/parse-preview", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as {
        format?: BookFormat;
        title?: string;
        author?: string;
        publisher?: string;
        publishDate?: string;
        isbn?: string;
        summary?: string;
        hasEmbeddedCover?: boolean;
        error?: string;
      };
      if (parsePreviewReqIdRef.current !== reqId) return;
      if (!res.ok) {
        setParsedMetaNotice(
          data.error || "未能自动解析文件元信息，可手动填写后继续保存"
        );
        return;
      }

      setForm((prev) => ({
        ...prev,
        format: dirtyFieldsForFileRef.current.has("format")
          ? prev.format
          : (data.format ?? inferred ?? prev.format),
        title: dirtyFieldsForFileRef.current.has("title")
          ? prev.title
          : (data.title ?? ""),
        author: dirtyFieldsForFileRef.current.has("author")
          ? prev.author
          : (data.author ?? ""),
        publisher: dirtyFieldsForFileRef.current.has("publisher")
          ? prev.publisher
          : (data.publisher ?? ""),
        publishDate: dirtyFieldsForFileRef.current.has("publishDate")
          ? prev.publishDate
          : (data.publishDate ?? ""),
        isbn: dirtyFieldsForFileRef.current.has("isbn")
          ? prev.isbn
          : (data.isbn ?? ""),
        summary: dirtyFieldsForFileRef.current.has("summary")
          ? prev.summary
          : (data.summary ?? ""),
      }));
      setParsedMetaNotice(
        data.hasEmbeddedCover
          ? "已自动读取新书的自带元信息与内嵌封面，以下字段可自由修改"
          : "已自动读取新书的自带元信息，以下字段可自由修改"
      );
    } catch {
      if (parsePreviewReqIdRef.current !== reqId) return;
      setParsedMetaNotice("自动读取元信息超时，可手动填写后保存");
    } finally {
      if (parsePreviewReqIdRef.current === reqId) {
        setParsingBookFile(false);
      }
    }
  };

  const handleCoverFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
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

  const toggleFormUserId = (userId: number) => {
    setForm((prev) => {
      const exists = prev.allowedUserIds.includes(userId);
      return {
        ...prev,
        allowedUserIds: exists
          ? prev.allowedUserIds.filter((id) => id !== userId)
          : [...prev.allowedUserIds, userId],
      };
    });
  };

  const handleSaveBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!editingBook && !bookFile) {
      setFormError("请上传电子书文件（支持 .epub、.txt、.pdf、.md）");
      return;
    }
    if (editingBook && !form.title.trim()) {
      setFormError("书名不能为空");
      return;
    }
    if (form.rating.trim() !== "") {
      const num = Number(form.rating);
      if (!Number.isFinite(num) || num < 0 || num > 10) {
        setFormError("评分必须在 0 到 10 之间");
        return;
      }
    }

    const cleanAllowedIds =
      form.visibility === "RESTRICTED" ? form.allowedUserIds : [];

    setSubmittingForm(true);
    try {
      if (!editingBook) {
        const fd = new FormData();
        fd.set("file", bookFile!);
        if (coverFile) fd.set("cover", coverFile);
        fd.set("title", form.title.trim());
        fd.set("subtitle", form.subtitle.trim());
        fd.set("author", form.author.trim());
        fd.set("rating", form.rating.trim());
        fd.set("publisher", form.publisher.trim());
        fd.set("publishDate", form.publishDate.trim());
        fd.set("isbn", form.isbn.trim());
        fd.set("format", form.format);
        fd.set("readStatus", form.readStatus);
        fd.set("categoryId", form.categoryId);
        fd.set("seriesId", form.seriesId);
        fd.set("seriesOrder", form.seriesId ? form.seriesOrder : "");
        fd.set("tags", form.tagsInput.trim());
        fd.set("summary", form.summary.trim());
        fd.set("visibility", form.visibility);
        fd.set("allowedUserIds", JSON.stringify(cleanAllowedIds));

        const res = await fetch("/api/books", {
          method: "POST",
          body: fd,
        });
        const data = (await res.json()) as {
          book?: BookItem;
          error?: string;
        };
        if (!res.ok || !data.book) {
          setFormError(data.error || "创建书籍失败");
          return;
        }
        setBookAccessMap((prev) => ({
          ...prev,
          [data.book!.id]: cleanAllowedIds,
        }));
        await refreshBooks();
        setFormModalOpen(false);
        showToast("success", `已创建书籍《${data.book.title}》`);
      } else {
        const needsMultipart = Boolean(bookFile || coverFile);
        let res: Response;

        if (needsMultipart) {
          const fd = new FormData();
          if (bookFile) fd.set("file", bookFile);
          if (coverFile) fd.set("cover", coverFile);
          if (form.removeCover && !coverFile) fd.set("removeCover", "true");
          fd.set("title", form.title.trim());
          fd.set("subtitle", form.subtitle.trim());
          fd.set("author", form.author.trim());
          fd.set("rating", form.rating.trim());
          fd.set("publisher", form.publisher.trim());
          fd.set("publishDate", form.publishDate.trim());
          fd.set("isbn", form.isbn.trim());
          fd.set("format", form.format);
          fd.set("readStatus", form.readStatus);
          fd.set("categoryId", form.categoryId);
          fd.set("seriesId", form.seriesId);
          fd.set("seriesOrder", form.seriesId ? form.seriesOrder : "");
          fd.set("tags", form.tagsInput.trim());
          fd.set("summary", form.summary.trim());
          fd.set("visibility", form.visibility);
          fd.set("allowedUserIds", JSON.stringify(cleanAllowedIds));
          res = await fetch(`/api/books/${editingBook.id}`, {
            method: "PATCH",
            body: fd,
          });
        } else {
          const payload = {
            title: form.title.trim(),
            subtitle: form.subtitle.trim() || null,
            author: form.author.trim(),
            rating: form.rating.trim() === "" ? null : Number(form.rating),
            publisher: form.publisher.trim() || null,
            publishDate: form.publishDate.trim() || null,
            isbn: form.isbn.trim() || null,
            format: form.format,
            readStatus: form.readStatus,
            categoryId: form.categoryId ? Number(form.categoryId) : null,
            seriesId: form.seriesId ? Number(form.seriesId) : null,
            seriesOrder:
              form.seriesId && form.seriesOrder.trim()
                ? Number(form.seriesOrder)
                : null,
            tags: form.tagsInput,
            summary: form.summary.trim() || null,
            removeCover: form.removeCover && !coverFile,
            visibility: form.visibility,
            allowedUserIds: cleanAllowedIds,
          };
          res = await fetch(`/api/books/${editingBook.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
        }

        const data = (await res.json()) as {
          book?: BookItem;
          allowedUserIds?: number[];
          error?: string;
        };
        if (!res.ok || !data.book) {
          setFormError(data.error || "保存书籍失败");
          return;
        }
        setBookAccessMap((prev) => ({
          ...prev,
          [editingBook.id]: data.allowedUserIds ?? cleanAllowedIds,
        }));
        await refreshBooks();
        setFormModalOpen(false);
        showToast("success", `已更新书籍《${data.book.title}》`);
      }
    } catch {
      setFormError("网络请求失败，请稍后重试");
    } finally {
      setSubmittingForm(false);
    }
  };

  const openAccessModal = (book: BookItem) => {
    setAccessModalBook(book);
    setAccessVisibility(book.visibility);
    setAccessUserIds(bookAccessMap[book.id] ?? []);
    setAccessUserSearch("");
    setAccessError(null);
    setAccessLoading(true);

    fetch(`/api/books/${book.publicId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { allowedUserIds?: number[] } | null) => {
        if (data && Array.isArray(data.allowedUserIds)) {
          setAccessUserIds(data.allowedUserIds);
          setBookAccessMap((prev) => ({ ...prev, [book.id]: data.allowedUserIds! }));
        }
      })
      .catch(() => {
        // use preloaded map
      })
      .finally(() => {
        setAccessLoading(false);
      });
  };

  const toggleAccessUserId = (uid: number) => {
    setAccessUserIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSaveAccess = async () => {
    if (!accessModalBook) return;
    setAccessSaving(true);
    setAccessError(null);
    try {
      const userIds = accessVisibility === "RESTRICTED" ? accessUserIds : [];
      const res = await fetch(`/api/books/${accessModalBook.id}/access`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visibility: accessVisibility,
          userIds,
        }),
      });
      const data = (await res.json()) as {
        bookId?: number;
        visibility?: BookVisibility;
        allowedUserIds?: number[];
        error?: string;
      };
      if (!res.ok) {
        setAccessError(data.error || "更新书籍权限失败");
        return;
      }
      const savedIds = data.allowedUserIds ?? userIds;
      setBookAccessMap((prev) => ({
        ...prev,
        [accessModalBook.id]: savedIds,
      }));
      await refreshBooks();
      setAccessModalBook(null);
      showToast("success", `已更新《${accessModalBook.title}》可见权限`);
    } catch {
      setAccessError("网络请求失败，请稍后重试");
    } finally {
      setAccessSaving(false);
    }
  };

  const handleDeleteBook = async () => {
    if (!deletingBook) return;
    setDeleteBusy(true);
    try {
      const res = await fetch(`/api/books/${deletingBook.id}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        showToast("error", data.error || "删除书籍失败");
        return;
      }
      await refreshBooks();
      setDeletingBook(null);
      showToast("success", `已删除书籍《${deletingBook.title}》`);
    } catch {
      showToast("error", "网络请求失败，请稍后重试");
    } finally {
      setDeleteBusy(false);
    }
  };

  const filteredFormReaders = useMemo(() => {
    const q = readerSearchInForm.trim().toLowerCase();
    if (!q) return nonAdminUsers;
    return nonAdminUsers.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q)
    );
  }, [nonAdminUsers, readerSearchInForm]);

  const filteredAccessUsers = useMemo(() => {
    const q = accessUserSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        (u.email ?? "").toLowerCase().includes(q)
    );
  }, [users, accessUserSearch]);

  const parsedTagChips = useMemo(
    () =>
      Array.from(
        new Set(
          form.tagsInput
            .split(/[,，、;；]+/)
            .map((t) => t.trim())
            .filter(Boolean)
        )
      ),
    [form.tagsInput]
  );

  const previewCoverSrc = useMemo(() => {
    if (coverPreviewUrl) return coverPreviewUrl;
    if (editingBook && !form.removeCover) return editingBook.coverUrl;
    return null;
  }, [coverPreviewUrl, editingBook, form.removeCover]);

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
            className="ml-2 rounded p-0.5 opacity-70 hover:opacity-100"
            aria-label="关闭提示"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            书籍管理
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            共 {accessibleTotal} 本电子书，当前筛选显示 {total} 本
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openCreateModal("single")}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            <span>新建书籍</span>
          </button>
          <button
            type="button"
            onClick={() => openCreateModal("directory")}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 shadow-xs transition hover:border-indigo-300 hover:text-indigo-700"
          >
            <FolderSearch className="h-4 w-4" />
            <span>目录扫描导入</span>
          </button>
        </div>
      </div>

      {/* Pending Public Review Alert */}
      {pendingReviewCount > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2 text-sm text-amber-900">
            <Clock className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              有 <strong className="font-bold">{pendingReviewCount} 本</strong>{" "}
              读者上传的书籍正在等待公开审核
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setReviewFilter((prev) => (prev === "PENDING" ? "" : "PENDING"))
            }
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
          >
            {reviewFilter === "PENDING" ? "查看全部书籍" : "仅看待审核申请"}
          </button>
        </div>
      )}

      {/* Sticky controls: pin filter + batch bars below the fixed admin header */}
      <div className="sticky top-16 z-30 space-y-5 bg-slate-50">
      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索书名、作者、ISBN、文件名..."
              aria-label="搜索书籍"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="按分类筛选"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">全部分类</option>
            {categoryOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={formatFilter}
            onChange={(e) => setFormatFilter(e.target.value)}
            aria-label="按格式筛选"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">全部格式</option>
            {BOOK_FORMATS.map((fmt) => (
              <option key={fmt} value={fmt}>
                {FORMAT_LABELS[fmt]}
              </option>
            ))}
          </select>

          <select
            value={visibilityFilter}
            onChange={(e) => setVisibilityFilter(e.target.value)}
            aria-label="按可见性筛选"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">全部可见性</option>
            {BOOK_VISIBILITIES.map((vis) => (
              <option key={vis} value={vis}>
                {VISIBILITY_LABELS[vis]}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) =>
              setSortBy(
                e.target.value as
                  | "recent"
                  | "rating"
                  | "publishDate"
                  | "title"
                  | "seriesOrder"
              )
            }
            aria-label="排序方式"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="recent">最新上架</option>
            <option value="rating">评分最高</option>
            <option value="publishDate">出版日期</option>
            <option value="title">书名排序</option>
            <option value="seriesOrder">丛书卷序</option>
          </select>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label
                htmlFor="readStatusFilter"
                className="text-xs font-medium text-slate-500"
              >
                阅读状态：
              </label>
              <select
                id="readStatusFilter"
                value={readStatusFilter}
                onChange={(e) => setReadStatusFilter(e.target.value)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">全部状态</option>
                {BOOK_READ_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {READ_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label
                htmlFor="reviewStatusFilter"
                className="text-xs font-medium text-slate-500"
              >
                公开审核：
              </label>
              <select
                id="reviewStatusFilter"
                value={reviewFilter}
                onChange={(e) => setReviewFilter(e.target.value)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">全部审核状态</option>
                {PUBLISH_REQUEST_STATUSES.filter((st) => st !== "NONE").map(
                  (st) => (
                    <option key={st} value={st}>
                      {REVIEW_STATUS_LABELS[st]}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              重置筛选
            </button>
          )}
        </div>
      </div>

      {/* Batch Action Bar */}
      {selectedBookIds.length > 0 && (
        <div
          role="region"
          aria-label="批量编辑操作栏"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/80 px-4 py-3 shadow-2xs"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs text-indigo-950">
            <CheckSquare className="h-4 w-4 text-indigo-600" />
            <span className="font-semibold">
              已选择 {selectedBookIds.length} 本书籍
            </span>
            <span className="text-indigo-300">|</span>
            <button
              type="button"
              onClick={toggleSelectAllFiltered}
              className="font-medium text-indigo-700 hover:text-indigo-900 hover:underline"
            >
              {allFilteredSelected
                ? "取消全选本页"
                : `全选本页 (${books.length} 本)`}
            </button>
            <button
              type="button"
              onClick={() => setSelectedBookIds([])}
              className="text-slate-500 hover:text-slate-800 hover:underline"
            >
              清空选择
            </button>
          </div>
          <button
            type="button"
            onClick={openBatchEditModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>批量编辑 ({selectedBookIds.length} 本)</span>
          </button>
        </div>
      )}
      </div>

      {/* Books Table */}
      <div
        ref={tableRef}
        className={`scroll-mt-48 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs transition-opacity ${
          booksLoading ? "opacity-60" : "opacity-100"
        }`}
      >
        {total === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-sm font-medium text-slate-700">
              {accessibleTotal === 0 ? "暂无书籍" : "没有符合筛选条件的书籍"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {accessibleTotal === 0
                ? "点击「新建书籍」上传您的第一本电子书"
                : "请尝试调整关键词或重置筛选条件"}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="全选本页书籍"
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                  </th>
                  <th className="px-4 py-3">书籍信息</th>
                  <th className="px-4 py-3">出版与评分</th>
                  <th className="px-4 py-3">分类 / 格式 / 状态</th>
                  <th className="px-4 py-3">可见性</th>
                  <th className="px-4 py-3 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {books.map((book) => {
                  const allowedCount =
                    book.allowedUserCount ??
                    bookAccessMap[book.id]?.length ??
                    0;
                  const isSelected = selectedBookIdSet.has(book.id);
                  return (
                    <tr
                      key={book.id}
                      className={`align-top transition ${
                        isSelected ? "bg-indigo-50/40" : "hover:bg-slate-50/70"
                      }`}
                    >
                      <td className="px-4 py-3.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleBookSelection(book.id)}
                          aria-label={`选择书籍：${book.title}`}
                          className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="flex items-start gap-3">
                          <CoverArt
                            title={book.title}
                            author={book.author}
                            coverUrl={book.coverUrl}
                            seed={book.id}
                            className="h-16 w-12 shrink-0 rounded-md"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="font-semibold text-slate-900">
                              {book.title}
                            </div>
                            {book.subtitle && (
                              <div className="text-xs text-slate-500">
                                {book.subtitle}
                              </div>
                            )}
                            <div className="text-xs text-slate-600">
                              作者：{book.author}
                            </div>
                            {book.seriesTitle && (
                              <div className="inline-flex items-center rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-700">
                                丛书：{book.seriesTitle}
                                {book.seriesOrder !== null
                                  ? ` · 第${book.seriesOrder}卷`
                                  : ""}
                              </div>
                            )}
                            {book.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {book.tags.slice(0, 5).map((tag) => (
                                  <span
                                    key={tag}
                                    className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600"
                                  >
                                    #{tag}
                                  </span>
                                ))}
                                {book.tags.length > 5 && (
                                  <span className="text-[11px] text-slate-400">
                                    +{book.tags.length - 5}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-xs text-slate-600">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1 font-medium text-slate-800">
                            {book.rating !== null ? (
                              <>
                                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                                <span>{formatRating(book.rating)} / 10</span>
                              </>
                            ) : (
                              <span className="font-normal text-slate-400">
                                暂无评分
                              </span>
                            )}
                          </div>
                          <div>出版社：{book.publisher || "—"}</div>
                          <div>出版日期：{formatDate(book.publishDate)}</div>
                          <div className="font-mono text-[11px] text-slate-500">
                            ISBN: {book.isbn || "—"}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            大小：{formatFileSize(book.fileSize)}
                          </div>
                          {book.filePath && (
                            <div className="flex items-center gap-1 pt-0.5 text-[11px] text-slate-500">
                              <span className="shrink-0 text-slate-400">
                                路径：
                              </span>
                              <span
                                title={book.filePath}
                                className="max-w-[210px] truncate font-mono text-[11px] text-slate-600"
                              >
                                {book.filePath}
                              </span>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(
                                      book.filePath!
                                    );
                                    showToast("success", "已复制书籍文件路径");
                                  } catch {
                                    showToast("error", "复制失败，请手动选择路径");
                                  }
                                }}
                                aria-label={`复制文件路径：${book.title}`}
                                title="复制文件路径"
                                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-indigo-600"
                              >
                                <Copy className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="flex flex-col items-start gap-1.5">
                          <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {book.categoryName || "未分类"}
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            <span className="inline-flex rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-semibold text-slate-700">
                              {book.format}
                            </span>
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${READ_STATUS_STYLES[book.readStatus]}`}
                            >
                              {READ_STATUS_LABELS[book.readStatus]}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <div className="space-y-1.5">
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${VISIBILITY_STYLES[book.visibility]}`}
                          >
                            {book.visibility === "RESTRICTED"
                              ? `${VISIBILITY_LABELS.RESTRICTED} (${allowedCount}人)`
                              : VISIBILITY_LABELS[book.visibility]}
                          </span>
                          {book.uploaderName && (
                            <div className="text-[11px] text-slate-500">
                              上传者：{book.uploaderName}
                            </div>
                          )}
                          {book.fileHash && (
                            <div
                              title={`SHA-256: ${book.fileHash}`}
                              className="font-mono text-[10px] text-slate-400"
                            >
                              HASH: {book.fileHash.slice(0, 10)}…
                            </div>
                          )}
                          {book.publishRequestStatus === "PENDING" && (
                            <div className="space-y-1 pt-0.5">
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                <Clock className="h-3 w-3" />
                                <span>待审核公开</span>
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openReviewModal(book, "approve")}
                                  aria-label={`通过公开申请：${book.title}`}
                                  className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                                >
                                  <CheckCircle2 className="h-3 w-3" />
                                  <span>通过</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openReviewModal(book, "reject")}
                                  aria-label={`驳回公开申请：${book.title}`}
                                  className="inline-flex items-center gap-0.5 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                                >
                                  <XCircle className="h-3 w-3" />
                                  <span>驳回</span>
                                </button>
                              </div>
                            </div>
                          )}
                          {book.publishRequestStatus === "REJECTED" && (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                                公开已驳回
                              </span>
                              {book.publishReviewNote && (
                                <div className="max-w-[180px] truncate text-[11px] text-slate-500">
                                  备注：{book.publishReviewNote}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <Link
                            href={`/read/${book.publicId}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            <span>阅读</span>
                          </Link>
                          <button
                            type="button"
                            onClick={() => openAccessModal(book)}
                            aria-label={`书籍权限：${book.title}`}
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            <span>权限</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(book)}
                            aria-label={`编辑书籍：${book.title}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>编辑</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingBook(book)}
                            aria-label={`删除书籍：${book.title}`}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>删除</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {total > ADMIN_BOOKS_PAGE_SIZE && (
        <nav
          aria-label="书籍管理分页"
          className="sticky bottom-0 z-30 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs"
        >
          <span className="text-xs text-slate-500">
            第 <strong className="text-slate-700">{page}</strong> / {totalPages}{" "}
            页 · 当前筛选共 {total} 本（每页 {ADMIN_BOOKS_PAGE_SIZE} 本）
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => goToPage(page - 1)}
              disabled={page <= 1 || booksLoading}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>上一页</span>
            </button>
            <button
              type="button"
              onClick={() => goToPage(page + 1)}
              disabled={page >= totalPages || booksLoading}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>下一页</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </nav>
      )}

      {/* Create / Edit Book Modal */}
      {formModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={editingBook ? "编辑书籍" : "新建书籍"}
        >
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  {editingBook ? `编辑书籍：${editingBook.title}` : "新建书籍"}
                </h3>
                <p className="text-xs text-slate-500">
                  {editingBook
                    ? "支持修改元数据、替换电子书文件或封面以及调整三态可见性"
                    : "上传 EPUB / TXT / PDF / MD / MOBI / AZW3 电子书，留空元数据可自动提取书籍内嵌信息"}
                </p>
              </div>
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

            {!editingBook && (
              <div
                className="flex items-center gap-2 border-b border-slate-200 bg-slate-50/80 px-6 py-2.5"
                role="tablist"
                aria-label="书籍导入方式"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={createImportMode === "single"}
                  onClick={() => setCreateImportMode("single")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    createImportMode === "single"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>单本上传</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={createImportMode === "directory"}
                  onClick={() => setCreateImportMode("directory")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                    createImportMode === "directory"
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 hover:bg-white hover:text-slate-900"
                  }`}
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  <span>目录扫描</span>
                </button>
              </div>
            )}

            {!editingBook && createImportMode === "directory" ? (
              <DirectoryImportPanel
                categories={categories}
                seriesList={seriesList}
                users={users}
                defaultScanDirectory={defaultScanDirectory}
                onImported={refreshBooks}
                onClose={closeFormModal}
              />
            ) : (
            <form
              onSubmit={handleSaveBook}
              className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
            >
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                >
                  {formError}
                </div>
              )}

              {/* File & Cover Upload */}
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 md:grid-cols-3">
                <div className="md:col-span-2 space-y-3">
                  <div>
                    <label
                      htmlFor="book-file-input"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      上传电子书文件 {editingBook ? "（可选，用于替换原文件）" : "*"}
                    </label>
                    <input
                      id="book-file-input"
                      type="file"
                      accept=".epub,.txt,.pdf,.md,.mobi,.prc,.azw3"
                      onChange={handleBookFileChange}
                      className="block w-full rounded-lg border border-slate-200 bg-white text-xs text-slate-700 file:mr-3 file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
                    />
                    {editingBook?.filePath && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        当前文件路径：
                        <span className="font-mono text-slate-700">
                          {editingBook.filePath}
                        </span>
                      </p>
                    )}
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      支持 .epub、.txt、.pdf、.md、.mobi、.azw3；选择文件后将自动读取书籍自带信息并回填到下方表单，可自由修改。
                    </p>
                    {parsingBookFile && (
                      <p className="mt-1 text-[11px] font-medium text-indigo-600">
                        正在读取书籍自带元信息...
                      </p>
                    )}
                    {parsedMetaNotice && !parsingBookFile && (
                      <p className="mt-1 rounded-md border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-medium text-emerald-800">
                        {parsedMetaNotice}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="book-cover-input"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      上传封面图（可选）
                    </label>
                    <input
                      id="book-cover-input"
                      type="file"
                      accept="image/*"
                      onChange={handleCoverFileChange}
                      className="block w-full rounded-lg border border-slate-200 bg-white text-xs text-slate-700 file:mr-3 file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
                    />
                    {editingBook?.coverUrl && (
                      <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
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
                        <span>移除当前封面（改为自动生成占位书封）</span>
                      </label>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white p-3">
                  <CoverArt
                    title={form.title || "书籍封面预览"}
                    author={form.author || "作者"}
                    coverUrl={previewCoverSrc}
                    className="h-32 w-24 rounded-md"
                  />
                  <span className="mt-2 text-[11px] text-slate-400">
                    {coverFile
                      ? `已选择：${coverFile.name}`
                      : previewCoverSrc
                        ? "当前封面预览"
                        : "自动生成封面预览"}
                  </span>
                </div>
              </div>

              <MetadataLookupPanel
                defaultQuery={form.title || form.isbn}
                onApply={applyExternalMetadata}
              />

              {/* Primary Metadata */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="book-title"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    书名 {editingBook ? "*" : "（留空则自动提取/取文件名）"}
                  </label>
                  <input
                    id="book-title"
                    type="text"
                    required={Boolean(editingBook)}
                    value={form.title}
                    onChange={(e) => {
                      markFieldDirty("title");
                      setForm((prev) => ({ ...prev, title: e.target.value }));
                    }}
                    placeholder="例如：三体"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="book-subtitle"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    副标题
                  </label>
                  <input
                    id="book-subtitle"
                    type="text"
                    value={form.subtitle}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, subtitle: e.target.value }))
                    }
                    placeholder="可选副标题"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="book-author"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    作者（留空默认从 EPUB 提取或未知作者）
                  </label>
                  <input
                    id="book-author"
                    type="text"
                    value={form.author}
                    onChange={(e) => {
                      markFieldDirty("author");
                      setForm((prev) => ({ ...prev, author: e.target.value }));
                    }}
                    placeholder="例如：刘慈欣"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="book-rating"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      评分（0–10）
                    </label>
                    <input
                      id="book-rating"
                      type="number"
                      min="0"
                      max="10"
                      step="0.1"
                      value={form.rating}
                      onChange={(e) => {
                        markFieldDirty("rating");
                        setForm((prev) => ({ ...prev, rating: e.target.value }));
                      }}
                      placeholder="9.5"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="book-format"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      格式
                    </label>
                    <select
                      id="book-format"
                      value={form.format}
                      onChange={(e) => {
                        markFieldDirty("format");
                        setForm((prev) => ({
                          ...prev,
                          format: e.target.value as BookFormat,
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    >
                      {BOOK_FORMATS.map((fmt) => (
                        <option key={fmt} value={fmt}>
                          {FORMAT_LABELS[fmt]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="book-publisher"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    出版社
                  </label>
                  <input
                    id="book-publisher"
                    type="text"
                    value={form.publisher}
                    onChange={(e) => {
                      markFieldDirty("publisher");
                      setForm((prev) => ({
                        ...prev,
                        publisher: e.target.value,
                      }));
                    }}
                    placeholder="例如：重庆出版社"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="book-publish-date"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      出版日期
                    </label>
                    <input
                      id="book-publish-date"
                      type="date"
                      value={form.publishDate}
                      onChange={(e) => {
                        markFieldDirty("publishDate");
                        setForm((prev) => ({
                          ...prev,
                          publishDate: e.target.value,
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="book-isbn"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      ISBN
                    </label>
                    <input
                      id="book-isbn"
                      type="text"
                      value={form.isbn}
                      onChange={(e) => {
                        markFieldDirty("isbn");
                        setForm((prev) => ({ ...prev, isbn: e.target.value }));
                      }}
                      placeholder="978-7-..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="book-category"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    所属分类
                  </label>
                  <select
                    id="book-category"
                    value={form.categoryId}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        categoryId: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  >
                    <option value="">未分类</option>
                    {categoryOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="book-read-status"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    阅读状态
                  </label>
                  <select
                    id="book-read-status"
                    value={form.readStatus}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        readStatus: e.target.value as BookReadStatus,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  >
                    {BOOK_READ_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {READ_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="col-span-2">
                    <label
                      htmlFor="book-series"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      所属丛书
                    </label>
                    <select
                      id="book-series"
                      value={form.seriesId}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          seriesId: e.target.value,
                          seriesOrder: e.target.value
                            ? prev.seriesOrder || "1"
                            : "",
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    >
                      <option value="">不属于任何丛书</option>
                      {seriesList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="book-series-order"
                      className="mb-1 block text-xs font-semibold text-slate-700"
                    >
                      卷序
                    </label>
                    <input
                      id="book-series-order"
                      type="number"
                      min="1"
                      step="1"
                      disabled={!form.seriesId}
                      value={form.seriesOrder}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          seriesOrder: e.target.value,
                        }))
                      }
                      placeholder="1"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="book-tags"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    标签（逗号分隔）
                  </label>
                  <input
                    id="book-tags"
                    type="text"
                    value={form.tagsInput}
                    onChange={(e) => {
                      markFieldDirty("tagsInput");
                      setForm((prev) => ({ ...prev, tagsInput: e.target.value }));
                    }}
                    placeholder="例如：科幻, 经典, 雨果奖"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                  {parsedTagChips.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {parsedTagChips.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700"
                        >
                          #{tag}
                          <button
                            type="button"
                            onClick={() => {
                              const next = parsedTagChips
                                .filter((t) => t !== tag)
                                .join(", ");
                              setForm((prev) => ({ ...prev, tagsInput: next }));
                            }}
                            aria-label={`移除标签 ${tag}`}
                            className="hover:text-indigo-900"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label
                  htmlFor="book-summary"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  内容简介
                </label>
                <textarea
                  id="book-summary"
                  rows={3}
                  value={form.summary}
                  onChange={(e) => {
                    markFieldDirty("summary");
                    setForm((prev) => ({ ...prev, summary: e.target.value }));
                  }}
                  placeholder="书籍内容简介或摘要..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              {/* Visibility Strategy */}
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                <div className="text-xs font-semibold text-slate-800">
                  可见性策略
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  {[
                    {
                      value: "PUBLIC" as BookVisibility,
                      label: "公开可见",
                      desc: "所有启用账号均可阅读",
                    },
                    {
                      value: "RESTRICTED" as BookVisibility,
                      label: "指定用户可见",
                      desc: "仅管理员与指定读者可见",
                    },
                    {
                      value: "PRIVATE" as BookVisibility,
                      label: "仅管理员",
                      desc: "完全对普通读者隐藏",
                    },
                  ].map((opt) => (
                    <label
                      key={opt.value}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition ${
                        form.visibility === opt.value
                          ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <input
                        type="radio"
                        name="book-visibility"
                        value={opt.value}
                        checked={form.visibility === opt.value}
                        onChange={() =>
                          setForm((prev) => ({
                            ...prev,
                            visibility: opt.value,
                          }))
                        }
                        className="mt-0.5 text-indigo-600 focus:ring-indigo-500"
                      />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          {opt.label}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {opt.desc}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>

                {form.visibility === "RESTRICTED" && (
                  <div className="space-y-2.5 rounded-lg border border-indigo-200 bg-white p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-indigo-900">
                        勾选授权读者（已选 {form.allowedUserIds.length} 人）
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              allowedUserIds: nonAdminUsers.map((u) => u.id),
                            }))
                          }
                          className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                        >
                          全选读者
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({ ...prev, allowedUserIds: [] }))
                          }
                          className="text-xs font-medium text-slate-500 hover:text-slate-700"
                        >
                          清空
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={readerSearchInForm}
                      onChange={(e) => setReaderSearchInForm(e.target.value)}
                      placeholder="搜索读者昵称或用户名..."
                      aria-label="搜索可授权读者"
                      className="w-full rounded-md border border-slate-200 px-3 py-1.5 text-xs focus:border-indigo-500 focus:outline-none"
                    />

                    {filteredFormReaders.length === 0 ? (
                      <p className="py-3 text-center text-xs text-slate-400">
                        暂无可选读者账号
                      </p>
                    ) : (
                      <div className="grid max-h-44 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
                        {filteredFormReaders.map((u) => {
                          const checked = form.allowedUserIds.includes(u.id);
                          return (
                            <label
                              key={u.id}
                              className={`flex cursor-pointer items-center justify-between rounded-md border px-2.5 py-2 text-xs transition ${
                                checked
                                  ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <span className="flex items-center gap-2 truncate">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleFormUserId(u.id)}
                                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                                <span className="truncate font-medium">
                                  {u.displayName}
                                </span>
                                <span className="text-slate-400">
                                  @{u.username}
                                </span>
                              </span>
                              {u.status === "DISABLED" && (
                                <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-600">
                                  已禁用
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={closeFormModal}
                  disabled={submittingForm}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submittingForm}
                  className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Upload className="h-4 w-4" />
                  <span>{submittingForm ? "保存中..." : "保存书籍"}</span>
                </button>
              </div>
            </form>
            )}
          </div>
        </div>
      )}

      {/* Quick Book Access Modal */}
      {accessModalBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="书籍可见权限"
        >
          <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  书籍可见权限
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  《{accessModalBook.title}》 · {accessModalBook.author}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccessModalBook(null)}
                aria-label="关闭权限弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {accessError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  {accessError}
                </div>
              )}

              <div className="space-y-2">
                {BOOK_VISIBILITIES.map((vis) => (
                  <label
                    key={vis}
                    className={`flex cursor-pointer items-center justify-between rounded-xl border px-4 py-3 transition ${
                      accessVisibility === vis
                        ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <input
                        type="radio"
                        name="quick-book-visibility"
                        value={vis}
                        checked={accessVisibility === vis}
                        onChange={() => setAccessVisibility(vis)}
                        className="text-indigo-600 focus:ring-indigo-500"
                      />
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {vis === "RESTRICTED"
                            ? "指定用户"
                            : VISIBILITY_LABELS[vis]}
                        </div>
                        <div className="text-xs text-slate-500">
                          {vis === "PUBLIC"
                            ? "全部正常用户默认可见并可读"
                            : vis === "RESTRICTED"
                              ? "仅勾选的用户与管理员可见"
                              : "仅管理员可见，所有读者均不可访问"}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${VISIBILITY_STYLES[vis]}`}
                    >
                      {vis}
                    </span>
                  </label>
                ))}
              </div>

              {accessVisibility === "RESTRICTED" && (
                <div className="space-y-3 rounded-xl border border-indigo-200 bg-slate-50/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      授权用户列表（已选 {accessUserIds.length} 人）
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setAccessUserIds(filteredAccessUsers.map((u) => u.id))
                        }
                        className="text-xs font-medium text-indigo-600 hover:text-indigo-800"
                      >
                        全选当前
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() => setAccessUserIds([])}
                        className="text-xs font-medium text-slate-500 hover:text-slate-700"
                      >
                        清空
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={accessUserSearch}
                      onChange={(e) => setAccessUserSearch(e.target.value)}
                      placeholder="搜索用户名、昵称或邮箱..."
                      aria-label="搜索授权用户"
                      className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  {accessLoading ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      正在加载当前授权名单...
                    </p>
                  ) : filteredAccessUsers.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">
                      没有匹配的用户
                    </p>
                  ) : (
                    <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                      {filteredAccessUsers.map((u) => {
                        const checked = accessUserIds.includes(u.id);
                        return (
                          <label
                            key={u.id}
                            className={`flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-xs transition ${
                              checked
                                ? "border-indigo-300 bg-indigo-50/80 text-indigo-950"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleAccessUserId(u.id)}
                                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                              />
                              <div>
                                <div className="font-medium">{u.displayName}</div>
                                <div className="text-[11px] text-slate-500">
                                  @{u.username}
                                  {u.email ? ` · ${u.email}` : ""}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  u.role === "ADMIN"
                                    ? "bg-indigo-100 text-indigo-700"
                                    : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {u.role === "ADMIN" ? "管理员" : "读者"}
                              </span>
                              {u.status === "DISABLED" && (
                                <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-medium text-rose-700">
                                  已禁用
                                </span>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setAccessModalBook(null)}
                disabled={accessSaving}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveAccess}
                disabled={accessSaving}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {accessSaving ? "保存中..." : "保存权限"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Edit Modal */}
      {batchModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="批量编辑书籍"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  批量编辑书籍（已选 {selectedBookIds.length} 本）
                </h3>
                <p className="text-xs text-slate-500">
                  仅会更新已勾选启用的字段，未启用的字段保持每本书原有信息不变
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                disabled={batchSaving}
                aria-label="关闭批量编辑弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveBatchEdit}
              className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-sm"
            >
              {batchError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
                >
                  {batchError}
                </div>
              )}

              <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                {/* 1. Author */}
                <div className="space-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={batchFields.author}
                      onChange={(e) =>
                        setBatchFields((p) => ({ ...p, author: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>修改作者</span>
                  </label>
                  {batchFields.author && (
                    <input
                      type="text"
                      value={batchValues.author}
                      onChange={(e) =>
                        setBatchValues((p) => ({ ...p, author: e.target.value }))
                      }
                      placeholder="例如：刘慈欣"
                      aria-label="批量设置作者"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    />
                  )}
                </div>

                {/* 2. Series */}
                <div className="space-y-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={batchFields.series}
                      onChange={(e) =>
                        setBatchFields((p) => ({ ...p, series: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="inline-flex items-center gap-1">
                      <Layers className="h-3.5 w-3.5 text-indigo-600" />
                      修改所属丛书
                    </span>
                  </label>
                  {batchFields.series && (
                    <div className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3">
                      <select
                        value={batchValues.seriesId}
                        onChange={(e) =>
                          setBatchValues((p) => ({
                            ...p,
                            seriesId: e.target.value,
                          }))
                        }
                        aria-label="批量设置所属丛书"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="">不属于任何丛书（移出丛书）</option>
                        {seriesList.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.title}
                          </option>
                        ))}
                      </select>

                      {batchValues.seriesId && (
                        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-700">
                          <label className="inline-flex cursor-pointer items-center gap-1.5">
                            <input
                              type="radio"
                              name="batch-series-order-mode"
                              checked={batchValues.seriesOrderMode === "sequential"}
                              onChange={() =>
                                setBatchValues((p) => ({
                                  ...p,
                                  seriesOrderMode: "sequential",
                                }))
                              }
                              className="text-indigo-600"
                            />
                            <span>按选中顺序自动顺延卷序，从第</span>
                          </label>
                          <input
                            type="number"
                            min="1"
                            step="1"
                            disabled={batchValues.seriesOrderMode !== "sequential"}
                            value={batchValues.seriesStartOrder}
                            onChange={(e) =>
                              setBatchValues((p) => ({
                                ...p,
                                seriesStartOrder: e.target.value,
                              }))
                            }
                            aria-label="批量编排丛书起始卷序"
                            className="w-16 rounded-md border border-slate-200 px-2 py-1 text-xs disabled:bg-slate-100"
                          />
                          <span className="text-xs text-slate-500">卷开始</span>
                          <label className="inline-flex cursor-pointer items-center gap-1.5">
                            <input
                              type="radio"
                              name="batch-series-order-mode"
                              checked={batchValues.seriesOrderMode === "keep"}
                              onChange={() =>
                                setBatchValues((p) => ({
                                  ...p,
                                  seriesOrderMode: "keep",
                                }))
                              }
                              className="text-indigo-600"
                            />
                            <span>保留各书原卷序</span>
                          </label>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* 3. Publisher & Publish Date */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                      <input
                        type="checkbox"
                        checked={batchFields.publisher}
                        onChange={(e) =>
                          setBatchFields((p) => ({
                            ...p,
                            publisher: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>修改出版社</span>
                    </label>
                    {batchFields.publisher && (
                      <input
                        type="text"
                        value={batchValues.publisher}
                        onChange={(e) =>
                          setBatchValues((p) => ({
                            ...p,
                            publisher: e.target.value,
                          }))
                        }
                        placeholder="留空则清空出版社"
                        aria-label="批量设置出版社"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                      <input
                        type="checkbox"
                        checked={batchFields.publishDate}
                        onChange={(e) =>
                          setBatchFields((p) => ({
                            ...p,
                            publishDate: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>修改出版日期</span>
                    </label>
                    {batchFields.publishDate && (
                      <input
                        type="date"
                        value={batchValues.publishDate}
                        onChange={(e) =>
                          setBatchValues((p) => ({
                            ...p,
                            publishDate: e.target.value,
                          }))
                        }
                        aria-label="批量设置出版日期"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                      />
                    )}
                  </div>
                </div>

                {/* 4. Category & Rating */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                      <input
                        type="checkbox"
                        checked={batchFields.category}
                        onChange={(e) =>
                          setBatchFields((p) => ({
                            ...p,
                            category: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>修改所属分类</span>
                    </label>
                    {batchFields.category && (
                      <select
                        value={batchValues.categoryId}
                        onChange={(e) =>
                          setBatchValues((p) => ({
                            ...p,
                            categoryId: e.target.value,
                          }))
                        }
                        aria-label="批量设置分类"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="">未分类（清空分类）</option>
                        {categoryOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                      <input
                        type="checkbox"
                        checked={batchFields.rating}
                        onChange={(e) =>
                          setBatchFields((p) => ({
                            ...p,
                            rating: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>修改评分（0–10）</span>
                    </label>
                    {batchFields.rating && (
                      <input
                        type="number"
                        min="0"
                        max="10"
                        step="0.1"
                        value={batchValues.rating}
                        onChange={(e) =>
                          setBatchValues((p) => ({
                            ...p,
                            rating: e.target.value,
                          }))
                        }
                        placeholder="留空则清空评分"
                        aria-label="批量设置评分"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                      />
                    )}
                  </div>
                </div>

                {/* 5. Read Status */}
                <div className="space-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={batchFields.readStatus}
                      onChange={(e) =>
                        setBatchFields((p) => ({
                          ...p,
                          readStatus: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>修改阅读状态</span>
                  </label>
                  {batchFields.readStatus && (
                    <select
                      value={batchValues.readStatus}
                      onChange={(e) =>
                        setBatchValues((p) => ({
                          ...p,
                          readStatus: e.target.value as BookReadStatus,
                        }))
                      }
                      aria-label="批量设置阅读状态"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                    >
                      {BOOK_READ_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {READ_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                {/* 6. Tags */}
                <div className="space-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={batchFields.tags}
                      onChange={(e) =>
                        setBatchFields((p) => ({ ...p, tags: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>修改标签</span>
                  </label>
                  {batchFields.tags && (
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                      <div className="flex flex-wrap gap-3 text-xs text-slate-700">
                        {[
                          { value: "append", label: "追加标签（保留原标签）" },
                          { value: "replace", label: "替换全部标签" },
                          { value: "clear", label: "清空全部标签" },
                        ].map((opt) => (
                          <label
                            key={opt.value}
                            className="inline-flex cursor-pointer items-center gap-1.5"
                          >
                            <input
                              type="radio"
                              name="batch-tags-mode"
                              checked={batchValues.tagsMode === opt.value}
                              onChange={() =>
                                setBatchValues((p) => ({
                                  ...p,
                                  tagsMode: opt.value as
                                    | "append"
                                    | "replace"
                                    | "clear",
                                }))
                              }
                              className="text-indigo-600"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>
                      {batchValues.tagsMode !== "clear" && (
                        <input
                          type="text"
                          value={batchValues.tagsInput}
                          onChange={(e) =>
                            setBatchValues((p) => ({
                              ...p,
                              tagsInput: e.target.value,
                            }))
                          }
                          placeholder="输入标签，用逗号分隔，例如：科幻, 雨果奖"
                          aria-label="批量设置标签"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* 7. Visibility */}
                <div className="space-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                    <input
                      type="checkbox"
                      checked={batchFields.visibility}
                      onChange={(e) =>
                        setBatchFields((p) => ({
                          ...p,
                          visibility: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>修改可见性策略</span>
                  </label>
                  {batchFields.visibility && (
                    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {BOOK_VISIBILITIES.map((vis) => (
                          <label
                            key={vis}
                            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
                              batchValues.visibility === vis
                                ? "border-indigo-500 bg-indigo-50 text-indigo-900"
                                : "border-slate-200 bg-white text-slate-700"
                            }`}
                          >
                            <input
                              type="radio"
                              name="batch-book-visibility"
                              value={vis}
                              checked={batchValues.visibility === vis}
                              onChange={() =>
                                setBatchValues((p) => ({
                                  ...p,
                                  visibility: vis,
                                }))
                              }
                              className="text-indigo-600"
                            />
                            <span>{VISIBILITY_LABELS[vis]}</span>
                          </label>
                        ))}
                      </div>

                      {batchValues.visibility === "RESTRICTED" && (
                        <div className="space-y-2 border-t border-slate-100 pt-2.5">
                          <div className="text-xs font-semibold text-indigo-900">
                            勾选授权读者（已选 {batchValues.allowedUserIds.length} 人）
                          </div>
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {nonAdminUsers.map((u) => {
                              const checked = batchValues.allowedUserIds.includes(
                                u.id
                              );
                              return (
                                <label
                                  key={u.id}
                                  className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                                    checked
                                      ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                                      : "border-slate-200 bg-white text-slate-700"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setBatchValues((p) => ({
                                        ...p,
                                        allowedUserIds: checked
                                          ? p.allowedUserIds.filter(
                                              (id) => id !== u.id
                                            )
                                          : [...p.allowedUserIds, u.id],
                                      }))
                                    }
                                    className="rounded border-slate-300 text-indigo-600"
                                  />
                                  <span className="truncate font-medium">
                                    {u.displayName}
                                  </span>
                                  <span className="text-slate-400">
                                    @{u.username}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setBatchModalOpen(false)}
                  disabled={batchSaving}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={batchSaving}
                  className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {batchSaving
                    ? "批量保存中..."
                    : `保存批量修改 (${selectedBookIds.length} 本)`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Public Request Review Modal */}
      {reviewTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={
            reviewTarget.action === "approve"
              ? "审核通过公开申请"
              : "驳回公开申请"
          }
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">
              {reviewTarget.action === "approve"
                ? "确认通过公开申请？"
                : "确认驳回公开申请？"}
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              {reviewTarget.action === "approve" ? (
                <>
                  审核通过后，《
                  <span className="font-semibold">
                    {reviewTarget.book.title}
                  </span>
                  》的可见性将变更为「公开」，全体正常读者均可在书库中阅读。
                </>
              ) : (
                <>
                  驳回后，《
                  <span className="font-semibold">
                    {reviewTarget.book.title}
                  </span>
                  》将保持当前非公开状态，仅已有可见权限的读者可阅读。
                </>
              )}
            </p>

            <form onSubmit={handleConfirmReview} className="mt-4 space-y-4">
              {reviewError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
                >
                  {reviewError}
                </div>
              )}
              <div>
                <label
                  htmlFor="review-note"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  审核备注（可选，驳回时建议填写原因）
                </label>
                <textarea
                  id="review-note"
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder={
                    reviewTarget.action === "approve"
                      ? "例如：书目合规，欢迎分享"
                      : "例如：封面或元数据不完整，请补充后重新申请"
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
              <div className="flex justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setReviewTarget(null)}
                  disabled={reviewBusy}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={reviewBusy}
                  className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${
                    reviewTarget.action === "approve"
                      ? "bg-emerald-600 hover:bg-emerald-700"
                      : "bg-rose-600 hover:bg-rose-700"
                  }`}
                >
                  {reviewBusy
                    ? "提交中..."
                    : reviewTarget.action === "approve"
                      ? "确认通过并公开"
                      : "确认驳回"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingBook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除书籍"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">
              确认删除书籍？
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              即将删除《<span className="font-semibold">{deletingBook.title}</span>
              》及其关联的文件、封面、授权记录、书架条目与阅读笔记。此操作不可恢复。
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingBook(null)}
                disabled={deleteBusy}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleDeleteBook}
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
