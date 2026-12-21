import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getDescendantCategoryIds } from "./categories";
import { getDb, nowIso, withTransaction } from "./db";
import { canUserAccessBookById, getAccessibleBookIdsForUser } from "./permissions";
import {
  buildTxtBookIndex,
  parseEbookBuffer,
  parseTxtMetadataOnly,
  type TxtBookIndex,
} from "./parsers";
import {
  computeBufferFingerprint,
  computeBufferHash,
  computeFileHash,
} from "./import-scanner";
import type {
  BookFormat,
  BookItem,
  BookReadStatus,
  BookRecord,
  BookVisibility,
  ParsedEbookContent,
  PublishRequestStatus,
  ReadingLocation,
  ReadingNoteItem,
  ReadingNoteRecord,
  ShelfStatus,
  UserRecord,
} from "./types";
import {
  BOOK_FORMATS,
  BOOK_READ_STATUSES,
  BOOK_VISIBILITIES,
  PUBLISH_REQUEST_STATUSES,
  SHELF_STATUSES,
} from "./types";
import {
  deleteBookFile,
  deleteCoverFile,
  getMimeType,
  resolveBookFilePath,
  saveBookBuffer,
  saveCoverBuffer,
  validateRasterCoverFile,
} from "./storage";

interface RawBookJoinRow extends BookRecord {
  category_name: string | null;
  series_title: string | null;
  uploader_name?: string | null;
  allowed_user_count?: number;
  file_path_display?: string;
  file_hash_display?: string | null;
  shelf_status?: ShelfStatus | null;
  progress_percent?: number | null;
  last_read_at?: string | null;
}

export interface BookListFilters {
  q?: string;
  categoryId?: number;
  seriesId?: number;
  tag?: string;
  format?: BookFormat;
  minRating?: number;
  readStatus?: BookReadStatus;
  visibility?: BookVisibility;
  publishRequestStatus?: PublishRequestStatus;
  sort?: "recent" | "rating" | "publishDate" | "title" | "seriesOrder";
  page?: number;
  pageSize?: number;
}

export function parseTagsInput(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((t) => (typeof t === "string" ? t.trim() : ""))
          .filter((t) => t.length > 0 && t.length <= 40)
      )
    );
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parseTagsInput(parsed);
        }
      } catch {
        // fall through to delimiter split
      }
    }
    return Array.from(
      new Set(
        trimmed
          .split(/[,，、;；]+/)
          .map((t) => t.trim())
          .filter((t) => t.length > 0 && t.length <= 40)
      )
    );
  }
  return [];
}

function safeParseTags(tagsJson: string): string[] {
  try {
    const parsed = JSON.parse(tagsJson);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch {
    return [];
  }
}

function safeParseLocation(jsonStr: string): ReadingLocation {
  try {
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === "object" ? (parsed as ReadingLocation) : {};
  } catch {
    return {};
  }
}

export const BOOK_PUBLIC_ID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function mapBookRowToItem(row: RawBookJoinRow): BookItem {
  return {
    id: row.id,
    publicId: row.public_id,
    title: row.title,
    subtitle: row.subtitle,
    author: row.author,
    rating: row.rating,
    publisher: row.publisher,
    publishDate: row.publish_date,
    isbn: row.isbn,
    format: row.format,
    readStatus: row.read_status,
    tags: safeParseTags(row.tags_json),
    categoryId: row.category_id,
    categoryName: row.category_name,
    seriesId: row.series_id,
    seriesTitle: row.series_title,
    seriesOrder: row.series_order,
    summary: row.summary,
    fileSize: row.file_size,
    filePath: row.file_path_display,
    fileHash: row.file_hash_display,
    uploadedBy: row.uploaded_by ?? null,
    uploaderName: row.uploader_name ?? null,
    coverUrl: row.cover_path,
    coverSource: row.cover_source,
    visibility: row.visibility,
    publishRequestStatus: row.publish_request_status ?? "NONE",
    publishRequestedAt: row.publish_requested_at ?? null,
    publishReviewedAt: row.publish_reviewed_at ?? null,
    publishReviewNote: row.publish_review_note ?? null,
    allowedUserCount:
      row.allowed_user_count !== undefined
        ? Number(row.allowed_user_count)
        : undefined,
    isOnShelf: row.shelf_status !== undefined && row.shelf_status !== null,
    shelfStatus: row.shelf_status ?? null,
    progressPercent: Number(row.progress_percent ?? 0),
    lastReadAt: row.last_read_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const BASE_BOOK_SELECT = `
  SELECT
    b.*,
    c.name AS category_name,
    s.title AS series_title,
    u.display_name AS uploader_name
  FROM books b
  LEFT JOIN categories c ON c.id = b.category_id
  LEFT JOIN series s ON s.id = b.series_id
  LEFT JOIN users u ON u.id = b.uploaded_by
`;

function getAccessibleBooksQueryRows(
  user: Pick<UserRecord, "id" | "role" | "status">,
  db: DatabaseSync,
  extraWhereSql = "",
  extraParams: unknown[] = []
): RawBookJoinRow[] {
  const accessibleIds = getAccessibleBookIdsForUser(user, db);
  if (accessibleIds !== null && accessibleIds.length === 0) {
    return [];
  }

  const conditions: string[] = [];
  const params: import("node:sqlite").SQLInputValue[] = [];

  if (accessibleIds !== null) {
    conditions.push(`b.id IN (${accessibleIds.map(() => "?").join(", ")})`);
    params.push(...accessibleIds);
  }

  if (extraWhereSql.trim()) {
    conditions.push(`(${extraWhereSql})`);
    params.push(...(extraParams as import("node:sqlite").SQLInputValue[]));
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const rows = db
    .prepare(`${BASE_BOOK_SELECT} ${whereClause}`)
    .all(...params) as unknown as RawBookJoinRow[];

  // Enrich with user's shelf & reading progress + admin's allowedUserCount
  const shelfMap = new Map<number, ShelfStatus>();
  const progressMap = new Map<number, { percent: number; lastReadAt: string }>();

  if (rows.length > 0 && user.id > 0) {
    const bookIds = rows.map((r) => r.id);
    const placeholders = bookIds.map(() => "?").join(", ");

    const shelfRows = db
      .prepare(
        `SELECT book_id, status FROM shelf_items WHERE user_id = ? AND book_id IN (${placeholders})`
      )
      .all(user.id, ...bookIds) as { book_id: number; status: ShelfStatus }[];
    for (const sr of shelfRows) {
      shelfMap.set(sr.book_id, sr.status);
    }

    const progRows = db
      .prepare(
        `SELECT book_id, progress_percent, last_read_at
         FROM reading_progress
         WHERE user_id = ? AND book_id IN (${placeholders})`
      )
      .all(user.id, ...bookIds) as {
      book_id: number;
      progress_percent: number;
      last_read_at: string;
    }[];
    for (const pr of progRows) {
      progressMap.set(pr.book_id, {
        percent: Number(pr.progress_percent),
        lastReadAt: pr.last_read_at,
      });
    }

    if (user.role === "ADMIN") {
      const accessCounts = db
        .prepare(
          `SELECT book_id, COUNT(*) AS cnt
           FROM book_user_access
           WHERE book_id IN (${placeholders})
           GROUP BY book_id`
        )
        .all(...bookIds) as { book_id: number; cnt: number }[];
      const accessMap = new Map<number, number>();
      for (const ac of accessCounts) {
        accessMap.set(ac.book_id, Number(ac.cnt));
      }
      for (const r of rows) {
        r.allowed_user_count = accessMap.get(r.id) ?? 0;
        r.file_path_display = `data/books/${path.basename(r.file_path)}`;
        r.file_hash_display = r.file_hash ?? null;
      }
    }
  }

  for (const r of rows) {
    const st = shelfMap.get(r.id);
    r.shelf_status = st ?? null;
    const pr = progressMap.get(r.id);
    r.progress_percent = pr?.percent ?? 0;
    r.last_read_at = pr?.lastReadAt ?? null;
  }

  return rows;
}

export function listBooksForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  filters: BookListFilters = {},
  db?: DatabaseSync
): {
  books: BookItem[];
  total: number;
  allTags: string[];
  page: number;
  pageSize: number;
  accessibleTotal: number;
} {
  const conn = db ?? getDb();
  const rows = getAccessibleBooksQueryRows(user, conn);

  // Collect all distinct tags across accessible books (before tag filter)
  const tagCounts = new Map<string, number>();
  for (const r of rows) {
    for (const tag of safeParseTags(r.tags_json)) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }
  const allTags = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
    .map(([tag]) => tag);

  let allowedCategorySet: Set<number> | null = null;
  if (filters.categoryId && Number.isInteger(filters.categoryId)) {
    allowedCategorySet = new Set(
      getDescendantCategoryIds(filters.categoryId, conn)
    );
  }

  const q = filters.q?.trim().toLowerCase() || "";
  const tagFilter = filters.tag?.trim() || "";

  const filtered = rows.filter((r) => {
    if (allowedCategorySet) {
      if (r.category_id === null || !allowedCategorySet.has(r.category_id)) {
        return false;
      }
    }
    if (filters.seriesId && r.series_id !== filters.seriesId) {
      return false;
    }
    if (filters.format && r.format !== filters.format) {
      return false;
    }
    if (
      filters.readStatus &&
      BOOK_READ_STATUSES.includes(filters.readStatus) &&
      r.read_status !== filters.readStatus
    ) {
      return false;
    }
    if (
      filters.visibility &&
      user.role === "ADMIN" &&
      BOOK_VISIBILITIES.includes(filters.visibility) &&
      r.visibility !== filters.visibility
    ) {
      return false;
    }
    if (
      filters.publishRequestStatus &&
      user.role === "ADMIN" &&
      PUBLISH_REQUEST_STATUSES.includes(filters.publishRequestStatus) &&
      (r.publish_request_status ?? "NONE") !== filters.publishRequestStatus
    ) {
      return false;
    }
    if (
      typeof filters.minRating === "number" &&
      Number.isFinite(filters.minRating)
    ) {
      if (r.rating === null || r.rating < filters.minRating) {
        return false;
      }
    }
    const tags = safeParseTags(r.tags_json);
    if (tagFilter && !tags.includes(tagFilter)) {
      return false;
    }
    if (q) {
      const haystack = [
        r.title,
        r.subtitle ?? "",
        r.author,
        r.publisher ?? "",
        r.isbn ?? "",
        r.summary ?? "",
        r.category_name ?? "",
        r.series_title ?? "",
        path.basename(r.file_path),
        tags.join(" "),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) {
        return false;
      }
    }
    return true;
  });

  const sort = filters.sort ?? "recent";
  filtered.sort((a, b) => {
    switch (sort) {
      case "rating":
        return (b.rating ?? -1) - (a.rating ?? -1) || b.id - a.id;
      case "publishDate":
        return (b.publish_date ?? "").localeCompare(a.publish_date ?? "") || b.id - a.id;
      case "title":
        return a.title.localeCompare(b.title, "zh-CN");
      case "seriesOrder":
        return (
          (a.series_order ?? 999999) - (b.series_order ?? 999999) ||
          b.id - a.id
        );
      case "recent":
      default:
        return b.created_at.localeCompare(a.created_at) || b.id - a.id;
    }
  });

  const total = filtered.length;
  const accessibleTotal = rows.length;
  const paginated = filters.page !== undefined || filters.pageSize !== undefined;
  const pageSize =
    filters.pageSize && filters.pageSize > 0
      ? Math.min(200, Math.floor(filters.pageSize))
      : total || 1;
  const requestedPage =
    filters.page && filters.page > 0 ? Math.floor(filters.page) : 1;
  // Clamp out-of-range pages so callers always get a usable page
  const maxPage = Math.max(1, Math.ceil(total / pageSize));
  const page = paginated ? Math.min(requestedPage, maxPage) : 1;
  const start = (page - 1) * pageSize;
  const paged = paginated ? filtered.slice(start, start + pageSize) : filtered;

  return {
    books: paged.map(mapBookRowToItem),
    total,
    allTags,
    page,
    pageSize,
    accessibleTotal,
  };
}

export function getBookDetailForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | {
      status: "ok";
      book: BookItem;
      allowedUserIds?: number[];
      seriesVolumes: BookItem[];
      notes: ReadingNoteItem[];
    } {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists || !access.book) {
    return { status: "not_found" };
  }
  if (!access.allowed) {
    return { status: "forbidden" };
  }

  const row = conn
    .prepare(`${BASE_BOOK_SELECT} WHERE b.id = ?`)
    .get(bookId) as unknown as RawBookJoinRow;

  let shelfRow: { status: ShelfStatus } | undefined;
  let progRow:
    | { progress_percent: number; last_read_at: string }
    | undefined;
  if (user.id > 0) {
    shelfRow = conn
      .prepare("SELECT status FROM shelf_items WHERE user_id = ? AND book_id = ?")
      .get(user.id, bookId) as { status: ShelfStatus } | undefined;

    progRow = conn
      .prepare(
        "SELECT progress_percent, last_read_at FROM reading_progress WHERE user_id = ? AND book_id = ?"
      )
      .get(user.id, bookId) as
      | { progress_percent: number; last_read_at: string }
      | undefined;
  }

  row.shelf_status = shelfRow?.status ?? null;
  row.progress_percent = progRow ? Number(progRow.progress_percent) : 0;
  row.last_read_at = progRow?.last_read_at ?? null;

  let allowedUserIds: number[] | undefined;
  if (user.role === "ADMIN") {
    const accessRows = conn
      .prepare("SELECT user_id FROM book_user_access WHERE book_id = ? ORDER BY user_id ASC")
      .all(bookId) as { user_id: number }[];
    allowedUserIds = accessRows.map((r) => r.user_id);
    row.allowed_user_count = allowedUserIds.length;
    row.file_path_display = `data/books/${path.basename(row.file_path)}`;
    row.file_hash_display = row.file_hash ?? null;
  }

  let seriesVolumes: BookItem[] = [];
  if (row.series_id !== null) {
    const { books } = listBooksForUser(
      user,
      { seriesId: row.series_id, sort: "seriesOrder" },
      conn
    );
    seriesVolumes = books;
  }

  let notes: ReadingNoteItem[] = [];
  if (user.id > 0) {
    const noteRows = conn
      .prepare(
        `SELECT * FROM reading_notes
         WHERE user_id = ? AND book_id = ?
         ORDER BY created_at DESC`
      )
      .all(user.id, bookId) as unknown as ReadingNoteRecord[];

    notes = noteRows.map((n) => ({
      id: n.id,
      bookId: n.book_id,
      bookPublicId: row.public_id,
      bookTitle: row.title,
      bookAuthor: row.author,
      type: n.type,
      location: safeParseLocation(n.location_json),
      selectedText: n.selected_text,
      content: n.content,
      color: n.color,
      createdAt: n.created_at,
      updatedAt: n.updated_at,
    }));
  }

  return {
    status: "ok",
    book: mapBookRowToItem(row),
    allowedUserIds,
    seriesVolumes,
    notes,
  };
}

export interface CreateBookInput {
  title: string;
  subtitle?: string | null;
  author: string;
  rating?: number | null;
  publisher?: string | null;
  publishDate?: string | null;
  isbn?: string | null;
  format: BookFormat;
  readStatus?: BookReadStatus;
  tags?: string[];
  categoryId?: number | null;
  seriesId?: number | null;
  seriesOrder?: number | null;
  summary?: string | null;
  filePath: string;
  fileSize: number;
  fileHash?: string | null;
  fileFingerprint?: string | null;
  coverPath?: string | null;
  coverSource?: "UPLOAD" | "EPUB" | "GENERATED";
  visibility?: BookVisibility;
  allowedUserIds?: number[];
  uploadedBy: number;
  publishRequestStatus?: PublishRequestStatus;
  publishRequestedBy?: number | null;
  publishRequestedAt?: string | null;
  publicId?: string;
}

export function createBookRecord(
  input: CreateBookInput,
  db?: DatabaseSync
): BookItem {
  const conn = db ?? getDb();
  const title = input.title.trim();
  const author = input.author.trim();
  if (!title) throw new Error("书籍标题不能为空");
  if (!author) throw new Error("作者不能为空");
  if (!BOOK_FORMATS.includes(input.format)) {
    throw new Error("不支持的电子书格式");
  }

  const readStatus: BookReadStatus =
    input.readStatus && BOOK_READ_STATUSES.includes(input.readStatus)
      ? input.readStatus
      : "UNREAD";
  const visibility: BookVisibility =
    input.visibility && BOOK_VISIBILITIES.includes(input.visibility)
      ? input.visibility
      : "PUBLIC";

  if (
    input.rating !== null &&
    input.rating !== undefined &&
    (!Number.isFinite(input.rating) || input.rating < 0 || input.rating > 10)
  ) {
    throw new Error("评分必须在 0 到 10 之间");
  }

  const seriesId = input.seriesId ?? null;
  const seriesOrder =
    seriesId !== null && input.seriesOrder ? Math.max(1, Math.trunc(input.seriesOrder)) : null;

  const tags = parseTagsInput(input.tags);
  const ts = nowIso();
  const coverSource = input.coverSource ?? (input.coverPath ? "UPLOAD" : "GENERATED");
  const publishRequestStatus: PublishRequestStatus =
    visibility === "PUBLIC"
      ? "NONE"
      : input.publishRequestStatus &&
          PUBLISH_REQUEST_STATUSES.includes(input.publishRequestStatus)
        ? input.publishRequestStatus
        : "NONE";
  const publishRequestedBy =
    publishRequestStatus === "PENDING" ? (input.publishRequestedBy ?? input.uploadedBy) : null;
  const publishRequestedAt =
    publishRequestStatus === "PENDING" ? (input.publishRequestedAt ?? ts) : null;
  const publicId = input.publicId?.trim() || crypto.randomUUID();

  const bookId = withTransaction(conn, () => {
    const res = conn
      .prepare(
        `INSERT INTO books (
          public_id, title, subtitle, author, rating, publisher, publish_date, isbn,
          format, read_status, tags_json, category_id, series_id, series_order,
          summary, file_path, file_size, file_hash, file_fingerprint, cover_path, cover_source, visibility,
          uploaded_by, publish_request_status, publish_requested_by, publish_requested_at,
          created_at, updated_at
        ) VALUES (${Array(28).fill("?").join(", ")})`
      )
      .run(
        publicId,
        title,
        input.subtitle?.trim() || null,
        author,
        input.rating ?? null,
        input.publisher?.trim() || null,
        input.publishDate?.trim() || null,
        input.isbn?.trim() || null,
        input.format,
        readStatus,
        JSON.stringify(tags),
        input.categoryId ?? null,
        seriesId,
        seriesOrder,
        input.summary?.trim() || null,
        input.filePath,
        input.fileSize,
        input.fileHash ?? null,
        input.fileFingerprint ?? null,
        input.coverPath ?? null,
        coverSource,
        visibility,
        input.uploadedBy,
        publishRequestStatus,
        publishRequestedBy,
        publishRequestedAt,
        ts,
        ts
      );

    const newId = Number(res.lastInsertRowid);

    if (visibility === "RESTRICTED" && input.allowedUserIds?.length) {
      const validUsers = new Set(
        (
          conn.prepare("SELECT id FROM users").all() as { id: number }[]
        ).map((u) => u.id)
      );
      const insertStmt = conn.prepare(
        "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
      );
      for (const uid of Array.from(new Set(input.allowedUserIds))) {
        if (validUsers.has(uid)) {
          insertStmt.run(newId, uid, ts);
        }
      }
    }

    return newId;
  });

  const detail = getBookDetailForUser(
    { id: input.uploadedBy, role: "ADMIN", status: "ACTIVE" },
    bookId,
    conn
  );
  if (detail.status !== "ok") {
    throw new Error("创建书籍后读取失败");
  }
  return detail.book;
}

export interface UpdateBookInput {
  title?: string;
  subtitle?: string | null;
  author?: string;
  rating?: number | null;
  publisher?: string | null;
  publishDate?: string | null;
  isbn?: string | null;
  format?: BookFormat;
  readStatus?: BookReadStatus;
  tags?: string[];
  categoryId?: number | null;
  seriesId?: number | null;
  seriesOrder?: number | null;
  summary?: string | null;
  filePath?: string;
  fileSize?: number;
  fileHash?: string | null;
  fileFingerprint?: string | null;
  coverPath?: string | null;
  coverSource?: "UPLOAD" | "EPUB" | "GENERATED";
  removeCover?: boolean;
  visibility?: BookVisibility;
  allowedUserIds?: number[];
}

export function updateBookRecord(
  bookId: number,
  input: UpdateBookInput,
  db?: DatabaseSync
): BookItem {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT * FROM books WHERE id = ?")
    .get(bookId) as unknown as BookRecord | undefined;

  if (!existing) {
    throw new Error("书籍不存在");
  }

  const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
  if (!nextTitle) throw new Error("书籍标题不能为空");

  const nextAuthor = input.author !== undefined ? input.author.trim() : existing.author;
  if (!nextAuthor) throw new Error("作者不能为空");

  const nextFormat = input.format ?? existing.format;
  if (!BOOK_FORMATS.includes(nextFormat)) {
    throw new Error("不支持的电子书格式");
  }

  const nextReadStatus = input.readStatus ?? existing.read_status;
  if (!BOOK_READ_STATUSES.includes(nextReadStatus)) {
    throw new Error("无效的阅读状态");
  }

  const nextVisibility = input.visibility ?? existing.visibility;
  if (!BOOK_VISIBILITIES.includes(nextVisibility)) {
    throw new Error("无效的可见性状态");
  }

  const ts = nowIso();
  let nextPublishStatus: PublishRequestStatus = existing.publish_request_status ?? "NONE";
  let nextPublishReviewedBy = existing.publish_reviewed_by ?? null;
  let nextPublishReviewedAt = existing.publish_reviewed_at ?? null;
  if (
    nextVisibility === "PUBLIC" &&
    existing.publish_request_status === "PENDING"
  ) {
    nextPublishStatus = "APPROVED";
    nextPublishReviewedAt = ts;
  } else if (
    nextVisibility !== "PUBLIC" &&
    existing.visibility === "PUBLIC"
  ) {
    nextPublishStatus = "NONE";
    nextPublishReviewedBy = null;
    nextPublishReviewedAt = null;
  }

  const nextRating =
    input.rating !== undefined ? input.rating : existing.rating;
  if (
    nextRating !== null &&
    (!Number.isFinite(nextRating) || nextRating < 0 || nextRating > 10)
  ) {
    throw new Error("评分必须在 0 到 10 之间");
  }

  const nextSeriesId =
    input.seriesId !== undefined ? input.seriesId : existing.series_id;
  let nextSeriesOrder =
    input.seriesOrder !== undefined ? input.seriesOrder : existing.series_order;
  if (nextSeriesId === null) {
    nextSeriesOrder = null;
  } else if (nextSeriesOrder !== null) {
    nextSeriesOrder = Math.max(1, Math.trunc(nextSeriesOrder));
  }

  const nextTags =
    input.tags !== undefined
      ? parseTagsInput(input.tags)
      : safeParseTags(existing.tags_json);

  const nextFilePath = input.filePath ?? existing.file_path;
  const nextFileSize = input.fileSize ?? existing.file_size;
  const nextFileHash =
    input.fileHash !== undefined ? input.fileHash : existing.file_hash;
  const nextFileFingerprint =
    input.fileFingerprint !== undefined
      ? input.fileFingerprint
      : existing.file_fingerprint;

  let oldCoverToDelete: string | null = null;
  let nextCoverPath = existing.cover_path;
  let nextCoverSource = existing.cover_source;
  if (input.removeCover) {
    oldCoverToDelete = existing.cover_path;
    nextCoverPath = null;
    nextCoverSource = "GENERATED";
  }
  if (input.coverPath !== undefined) {
    if (existing.cover_path && existing.cover_path !== input.coverPath) {
      oldCoverToDelete = existing.cover_path;
    }
    nextCoverPath = input.coverPath;
    nextCoverSource =
      input.coverSource ?? (input.coverPath ? "UPLOAD" : "GENERATED");
  } else if (input.coverSource !== undefined) {
    nextCoverSource = input.coverSource;
  }

  const updatedAt = nowIso();

  withTransaction(conn, () => {
    conn
      .prepare(
        `UPDATE books
         SET title = ?, subtitle = ?, author = ?, rating = ?, publisher = ?,
             publish_date = ?, isbn = ?, format = ?, read_status = ?, tags_json = ?,
             category_id = ?, series_id = ?, series_order = ?, summary = ?,
             file_path = ?, file_size = ?, file_hash = ?, file_fingerprint = ?, cover_path = ?, cover_source = ?,
             visibility = ?, publish_request_status = ?, publish_reviewed_by = ?, publish_reviewed_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextTitle,
        input.subtitle !== undefined ? input.subtitle?.trim() || null : existing.subtitle,
        nextAuthor,
        nextRating,
        input.publisher !== undefined
          ? input.publisher?.trim() || null
          : existing.publisher,
        input.publishDate !== undefined
          ? input.publishDate?.trim() || null
          : existing.publish_date,
        input.isbn !== undefined ? input.isbn?.trim() || null : existing.isbn,
        nextFormat,
        nextReadStatus,
        JSON.stringify(nextTags),
        input.categoryId !== undefined ? input.categoryId : existing.category_id,
        nextSeriesId,
        nextSeriesOrder,
        input.summary !== undefined ? input.summary?.trim() || null : existing.summary,
        nextFilePath,
        nextFileSize,
        nextFileHash,
        nextFileFingerprint,
        nextCoverPath,
        nextCoverSource,
        nextVisibility,
        nextPublishStatus,
        nextPublishReviewedBy,
        nextPublishReviewedAt,
        updatedAt,
        bookId
      );

    if (input.allowedUserIds !== undefined) {
      const validUsers = new Set(
        (conn.prepare("SELECT id FROM users").all() as { id: number }[]).map(
          (u) => u.id
        )
      );
      conn.prepare("DELETE FROM book_user_access WHERE book_id = ?").run(bookId);
      if (nextVisibility === "RESTRICTED") {
        const ts = nowIso();
        const insertStmt = conn.prepare(
          "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
        );
        for (const uid of Array.from(new Set(input.allowedUserIds))) {
          if (validUsers.has(uid)) {
            insertStmt.run(bookId, uid, ts);
          }
        }
      }
    } else if (nextVisibility !== "RESTRICTED") {
      // Clean stale grants when switching away from RESTRICTED
      conn.prepare("DELETE FROM book_user_access WHERE book_id = ?").run(bookId);
    }
  });

  if (input.filePath && input.filePath !== existing.file_path) {
    deleteBookFile(existing.file_path);
  }
  if (oldCoverToDelete) {
    deleteCoverFile(oldCoverToDelete);
  }

  const updated = conn
    .prepare(`${BASE_BOOK_SELECT} WHERE b.id = ?`)
    .get(bookId) as unknown as RawBookJoinRow;

  const accessRow = conn
    .prepare("SELECT COUNT(*) AS cnt FROM book_user_access WHERE book_id = ?")
    .get(bookId) as { cnt: number };
  updated.allowed_user_count = Number(accessRow.cnt);

  return mapBookRowToItem(updated);
}

export interface BatchUpdateBooksPatch {
  author?: string;
  publisher?: string | null;
  publishDate?: string | null;
  rating?: number | null;
  categoryId?: number | null;
  series?: {
    seriesId: number | null;
    startOrder?: number | null;
    keepExistingOrder?: boolean;
  };
  readStatus?: BookReadStatus;
  tags?: {
    mode: "append" | "replace" | "clear";
    values: string[];
  };
  visibility?: BookVisibility;
  allowedUserIds?: number[];
}

export function batchUpdateBooks(
  bookIds: number[],
  patch: BatchUpdateBooksPatch,
  db?: DatabaseSync
): number {
  const conn = db ?? getDb();
  const orderedUniqueIds = Array.from(
    new Set(bookIds.filter((id) => Number.isInteger(id) && id > 0))
  );
  if (orderedUniqueIds.length === 0) {
    throw new Error("请至少选择一本需要批量编辑的书籍");
  }

  const hasAnyField =
    patch.author !== undefined ||
    patch.publisher !== undefined ||
    patch.publishDate !== undefined ||
    patch.rating !== undefined ||
    patch.categoryId !== undefined ||
    patch.series !== undefined ||
    patch.readStatus !== undefined ||
    patch.tags !== undefined ||
    patch.visibility !== undefined;

  if (!hasAnyField) {
    throw new Error("请至少启用一个需要批量修改的字段");
  }

  if (patch.author !== undefined && !patch.author.trim()) {
    throw new Error("作者不能为空");
  }

  if (
    patch.rating !== undefined &&
    patch.rating !== null &&
    (!Number.isFinite(patch.rating) || patch.rating < 0 || patch.rating > 10)
  ) {
    throw new Error("评分必须在 0 到 10 之间");
  }

  if (
    patch.readStatus !== undefined &&
    !BOOK_READ_STATUSES.includes(patch.readStatus)
  ) {
    throw new Error("无效的阅读状态");
  }

  if (
    patch.visibility !== undefined &&
    !BOOK_VISIBILITIES.includes(patch.visibility)
  ) {
    throw new Error("无效的可见性策略");
  }

  if (patch.categoryId !== undefined && patch.categoryId !== null) {
    const catExists = conn
      .prepare("SELECT id FROM categories WHERE id = ?")
      .get(patch.categoryId) as { id: number } | undefined;
    if (!catExists) {
      throw new Error("所选分类不存在");
    }
  }

  if (patch.series !== undefined && patch.series.seriesId !== null) {
    const seriesExists = conn
      .prepare("SELECT id FROM series WHERE id = ?")
      .get(patch.series.seriesId) as { id: number } | undefined;
    if (!seriesExists) {
      throw new Error("所选丛书不存在");
    }
  }

  if (
    patch.series?.startOrder !== undefined &&
    patch.series.startOrder !== null &&
    (!Number.isInteger(patch.series.startOrder) || patch.series.startOrder < 1)
  ) {
    throw new Error("起始卷序必须为大于等于 1 的整数");
  }

  const cleanTagsValues = patch.tags ? parseTagsInput(patch.tags.values) : [];
  if (
    patch.tags &&
    patch.tags.mode === "append" &&
    cleanTagsValues.length === 0
  ) {
    throw new Error("请至少输入一个需要追加的标签");
  }

  return withTransaction(conn, () => {
    const validUsers = new Set(
      (conn.prepare("SELECT id FROM users").all() as { id: number }[]).map(
        (u) => u.id
      )
    );
    const ts = nowIso();
    let updatedCount = 0;

    for (let idx = 0; idx < orderedUniqueIds.length; idx++) {
      const bookId = orderedUniqueIds[idx];
      const existing = conn
        .prepare("SELECT * FROM books WHERE id = ?")
        .get(bookId) as unknown as BookRecord | undefined;

      if (!existing) {
        throw new Error(`书籍不存在（ID: ${bookId}）`);
      }

      const nextAuthor =
        patch.author !== undefined ? patch.author.trim() : existing.author;
      const nextPublisher =
        patch.publisher !== undefined
          ? patch.publisher?.trim() || null
          : existing.publisher;
      const nextPublishDate =
        patch.publishDate !== undefined
          ? patch.publishDate?.trim() || null
          : existing.publish_date;
      const nextRating =
        patch.rating !== undefined ? patch.rating : existing.rating;
      const nextCategoryId =
        patch.categoryId !== undefined ? patch.categoryId : existing.category_id;

      let nextSeriesId = existing.series_id;
      let nextSeriesOrder = existing.series_order;
      if (patch.series !== undefined) {
        nextSeriesId = patch.series.seriesId;
        if (nextSeriesId === null) {
          nextSeriesOrder = null;
        } else if (
          patch.series.startOrder !== undefined &&
          patch.series.startOrder !== null
        ) {
          nextSeriesOrder = patch.series.startOrder + idx;
        } else if (patch.series.keepExistingOrder) {
          nextSeriesOrder = existing.series_order;
        } else {
          nextSeriesOrder = existing.series_order;
        }
      }

      const nextReadStatus =
        patch.readStatus !== undefined ? patch.readStatus : existing.read_status;

      let nextTags = safeParseTags(existing.tags_json);
      if (patch.tags) {
        if (patch.tags.mode === "clear") {
          nextTags = [];
        } else if (patch.tags.mode === "replace") {
          nextTags = cleanTagsValues;
        } else {
          nextTags = Array.from(new Set([...nextTags, ...cleanTagsValues]));
        }
      }

      const nextVisibility =
        patch.visibility !== undefined ? patch.visibility : existing.visibility;

      let nextPublishStatus: PublishRequestStatus =
        existing.publish_request_status ?? "NONE";
      let nextPublishReviewedAt = existing.publish_reviewed_at ?? null;
      if (nextVisibility === "PUBLIC" && nextPublishStatus === "PENDING") {
        nextPublishStatus = "APPROVED";
        nextPublishReviewedAt = ts;
      } else if (nextVisibility !== "PUBLIC" && existing.visibility === "PUBLIC") {
        nextPublishStatus = "NONE";
        nextPublishReviewedAt = null;
      }

      const res = conn
        .prepare(
          `UPDATE books
           SET author = ?, publisher = ?, publish_date = ?, rating = ?,
               category_id = ?, series_id = ?, series_order = ?,
               read_status = ?, tags_json = ?, visibility = ?,
               publish_request_status = ?, publish_reviewed_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextAuthor,
          nextPublisher,
          nextPublishDate,
          nextRating,
          nextCategoryId,
          nextSeriesId,
          nextSeriesOrder,
          nextReadStatus,
          JSON.stringify(nextTags),
          nextVisibility,
          nextPublishStatus,
          nextPublishReviewedAt,
          ts,
          bookId
        );

      updatedCount += Number(res.changes);

      if (patch.visibility !== undefined) {
        conn
          .prepare("DELETE FROM book_user_access WHERE book_id = ?")
          .run(bookId);
        if (nextVisibility === "RESTRICTED" && patch.allowedUserIds?.length) {
          const insertStmt = conn.prepare(
            "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
          );
          for (const uid of Array.from(new Set(patch.allowedUserIds))) {
            if (Number.isInteger(uid) && uid > 0 && validUsers.has(uid)) {
              insertStmt.run(bookId, uid, ts);
            }
          }
        }
      }
    }

    return updatedCount;
  });
}

export function setBookVisibilityAndAccess(
  bookId: number,
  visibility: BookVisibility,
  userIds: number[],
  db?: DatabaseSync
): { bookId: number; visibility: BookVisibility; allowedUserIds: number[] } {
  const conn = db ?? getDb();
  if (!BOOK_VISIBILITIES.includes(visibility)) {
    throw new Error("无效的可见性类型");
  }

  const existing = conn
    .prepare("SELECT id FROM books WHERE id = ?")
    .get(bookId) as { id: number } | undefined;
  if (!existing) {
    throw new Error("书籍不存在");
  }

  const allowedUserIds = withTransaction(conn, () => {
    const current = conn
      .prepare("SELECT visibility, publish_request_status FROM books WHERE id = ?")
      .get(bookId) as
      | { visibility: BookVisibility; publish_request_status: PublishRequestStatus }
      | undefined;
    const ts = nowIso();
    const nextPublishStatus: PublishRequestStatus =
      visibility === "PUBLIC" && current?.publish_request_status === "PENDING"
        ? "APPROVED"
        : visibility !== "PUBLIC" && current?.visibility === "PUBLIC"
          ? "NONE"
          : (current?.publish_request_status ?? "NONE");

    conn
      .prepare(
        "UPDATE books SET visibility = ?, publish_request_status = ?, updated_at = ? WHERE id = ?"
      )
      .run(visibility, nextPublishStatus, ts, bookId);

    conn.prepare("DELETE FROM book_user_access WHERE book_id = ?").run(bookId);

    if (visibility !== "RESTRICTED") {
      return [];
    }

    const validUsers = new Set(
      (conn.prepare("SELECT id FROM users").all() as { id: number }[]).map(
        (u) => u.id
      )
    );
    const insertStmt = conn.prepare(
      "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
    );
    const applied: number[] = [];
    for (const uid of Array.from(new Set(userIds))) {
      if (Number.isInteger(uid) && uid > 0 && validUsers.has(uid)) {
        insertStmt.run(bookId, uid, ts);
        applied.push(uid);
      }
    }
    return applied;
  });

  return { bookId, visibility, allowedUserIds };
}

export function deleteBookRecord(bookId: number, db?: DatabaseSync): void {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT * FROM books WHERE id = ?")
    .get(bookId) as unknown as BookRecord | undefined;

  if (!existing) {
    throw new Error("书籍不存在");
  }

  withTransaction(conn, () => {
    conn.prepare("DELETE FROM books WHERE id = ?").run(bookId);
  });

  deleteBookFile(existing.file_path);
  if (existing.cover_source !== "GENERATED") {
    deleteCoverFile(existing.cover_path);
  }
}

interface CachedContentEntry {
  key: string;
  content: ParsedEbookContent;
}

interface CachedTxtIndexEntry {
  key: string;
  index: TxtBookIndex;
  approxBytes: number;
  lastAccessedAt: number;
}

const contentCache = new Map<number, CachedContentEntry>();
const MAX_CONTENT_CACHE = 12;

const txtIndexCache = new Map<number, CachedTxtIndexEntry>();
const MAX_TXT_CACHE_ENTRIES = 4;
const MAX_TXT_CACHE_BYTES = 64 * 1024 * 1024;

function getOrLoadTxtIndex(
  bookId: number,
  bookRow: BookRecord
): TxtBookIndex {
  const cacheKey = `${bookRow.id}:${bookRow.updated_at}:${bookRow.file_path}:${bookRow.format}`;
  const cached = txtIndexCache.get(bookId);
  if (cached && cached.key === cacheKey) {
    cached.lastAccessedAt = Date.now();
    return cached.index;
  }

  const resolved = resolveBookFilePath(bookRow.file_path);
  if (!fs.existsSync(resolved)) {
    throw new Error("电子书源文件缺失");
  }
  const buffer = fs.readFileSync(resolved);
  const index = buildTxtBookIndex(buffer, bookRow.title);
  const approxBytes = buffer.length + index.totalChars * 2;

  txtIndexCache.set(bookId, {
    key: cacheKey,
    index,
    approxBytes,
    lastAccessedAt: Date.now(),
  });

  let totalBytes = 0;
  for (const entry of txtIndexCache.values()) {
    totalBytes += entry.approxBytes;
  }
  while (
    txtIndexCache.size > MAX_TXT_CACHE_ENTRIES ||
    (txtIndexCache.size > 1 && totalBytes > MAX_TXT_CACHE_BYTES)
  ) {
    let oldestId: number | null = null;
    let oldestTs = Infinity;
    for (const [id, entry] of txtIndexCache.entries()) {
      if (id === bookId) continue;
      if (entry.lastAccessedAt < oldestTs) {
        oldestTs = entry.lastAccessedAt;
        oldestId = id;
      }
    }
    if (oldestId === null) break;
    const removed = txtIndexCache.get(oldestId);
    if (removed) totalBytes -= removed.approxBytes;
    txtIndexCache.delete(oldestId);
  }

  return index;
}

export function clearBookContentCache(bookId?: number): void {
  if (bookId !== undefined) {
    contentCache.delete(bookId);
    txtIndexCache.delete(bookId);
  } else {
    contentCache.clear();
    txtIndexCache.clear();
  }
}

export async function getBookReaderPayload(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync,
  options?: { chapterIndex?: number }
): Promise<
  | { status: "not_found" }
  | { status: "forbidden" }
  | {
      status: "ok";
      book: BookItem;
      content: ParsedEbookContent;
      fileUrl: string;
      progress: {
        progressPercent: number;
        location: ReadingLocation;
        lastReadAt: string | null;
      };
      notes: ReadingNoteItem[];
    }
> {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists || !access.book) {
    return { status: "not_found" };
  }
  if (!access.allowed) {
    return { status: "forbidden" };
  }

  const detail = getBookDetailForUser(user, bookId, conn);
  if (detail.status !== "ok") {
    return detail;
  }

  const bookRow = access.book;
  const fileUrl = `/api/books/${bookRow.public_id}/file`;

  const progRow = conn
    .prepare(
      "SELECT progress_percent, location_json, last_read_at FROM reading_progress WHERE user_id = ? AND book_id = ?"
    )
    .get(user.id, bookId) as
    | { progress_percent: number; location_json: string; last_read_at: string }
    | undefined;

  const savedLocation: ReadingLocation = progRow
    ? safeParseLocation(progRow.location_json)
    : {};

  let parsedContent: ParsedEbookContent;

  if (bookRow.format === "TXT") {
    const index = getOrLoadTxtIndex(bookId, bookRow);
    const requestedIdx =
      typeof options?.chapterIndex === "number" &&
      Number.isInteger(options.chapterIndex)
        ? options.chapterIndex
        : typeof savedLocation.chapterIndex === "number" &&
            Number.isInteger(savedLocation.chapterIndex)
          ? savedLocation.chapterIndex
          : 0;
    const initialIdx = Math.min(
      index.totalChapters - 1,
      Math.max(0, requestedIdx)
    );
    const initialChapter = index.getChapter(initialIdx);
    parsedContent = {
      format: "TXT",
      title: index.title,
      author: bookRow.author || "未知作者",
      chapters: [initialChapter],
      toc: index.toc,
      lazyChapters: true,
    };
  } else {
    const cacheKey = `${bookRow.id}:${bookRow.updated_at}:${bookRow.file_path}:${bookRow.format}`;
    const cached = contentCache.get(bookId);
    if (cached && cached.key === cacheKey) {
      parsedContent = cached.content;
    } else {
      const resolved = resolveBookFilePath(bookRow.file_path);
      if (!fs.existsSync(resolved)) {
        throw new Error("电子书源文件缺失");
      }
      const buffer = fs.readFileSync(resolved);
      parsedContent = await parseEbookBuffer(
        bookRow.format,
        buffer,
        bookRow.title
      );

      if (contentCache.size >= MAX_CONTENT_CACHE) {
        const firstKey = contentCache.keys().next().value;
        if (firstKey !== undefined) contentCache.delete(firstKey);
      }
      contentCache.set(bookId, { key: cacheKey, content: parsedContent });
    }
  }

  return {
    status: "ok",
    book: detail.book,
    content: parsedContent,
    fileUrl,
    progress: {
      progressPercent: progRow ? Number(progRow.progress_percent) : 0,
      location: savedLocation,
      lastReadAt: progRow?.last_read_at ?? null,
    },
    notes: detail.notes,
  };
}

export function getBookTxtChapter(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  chapterIndex: number,
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "invalid_format" }
  | { status: "invalid_index" }
  | {
      status: "ok";
      chapter: ParsedEbookContent["chapters"][number];
      totalChapters: number;
    } {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists || !access.book) {
    return { status: "not_found" };
  }
  if (!access.allowed) {
    return { status: "forbidden" };
  }
  if (access.book.format !== "TXT") {
    return { status: "invalid_format" };
  }
  const index = getOrLoadTxtIndex(bookId, access.book);
  if (
    !Number.isInteger(chapterIndex) ||
    chapterIndex < 0 ||
    chapterIndex >= index.totalChapters
  ) {
    return { status: "invalid_index" };
  }
  return {
    status: "ok",
    chapter: index.getChapter(chapterIndex),
    totalChapters: index.totalChapters,
  };
}

export function getBookFileForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "missing_file" }
  | {
      status: "ok";
      buffer: Buffer;
      mimeType: string;
      filename: string;
      book: BookRecord;
    } {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists || !access.book) {
    return { status: "not_found" };
  }
  if (!access.allowed) {
    return { status: "forbidden" };
  }

  const book = access.book;
  const resolved = resolveBookFilePath(book.file_path);
  if (!fs.existsSync(resolved)) {
    return { status: "missing_file" };
  }

  const buffer = fs.readFileSync(resolved);
  const ext = path.extname(book.file_path).replace(".", "") || book.format.toLowerCase();
  const safeAsciiName = book.title.replace(/[\\/:*?"<>|]/g, "_");
  return {
    status: "ok",
    buffer,
    mimeType: getMimeType(ext),
    filename: `${safeAsciiName}.${ext}`,
    book,
  };
}

export function getBookByPublicId(
  publicId: string,
  db?: DatabaseSync
): BookRecord | null {
  const normalized = publicId.trim();
  if (!BOOK_PUBLIC_ID_REGEX.test(normalized)) {
    return null;
  }
  const conn = db ?? getDb();
  const row = conn
    .prepare("SELECT * FROM books WHERE public_id = ?")
    .get(normalized) as unknown as BookRecord | undefined;
  return row ?? null;
}

export function getBookDetailForUserByPublicId(
  user: Pick<UserRecord, "id" | "role" | "status">,
  publicId: string,
  db?: DatabaseSync
): ReturnType<typeof getBookDetailForUser> {
  const conn = db ?? getDb();
  const book = getBookByPublicId(publicId, conn);
  if (!book) {
    return { status: "not_found" };
  }
  return getBookDetailForUser(user, book.id, conn);
}

export async function getBookReaderPayloadByPublicId(
  user: Pick<UserRecord, "id" | "role" | "status">,
  publicId: string,
  db?: DatabaseSync,
  options?: { chapterIndex?: number }
): ReturnType<typeof getBookReaderPayload> {
  const conn = db ?? getDb();
  const book = getBookByPublicId(publicId, conn);
  if (!book) {
    return { status: "not_found" };
  }
  return getBookReaderPayload(user, book.id, conn, options);
}

export function getBookTxtChapterByPublicId(
  user: Pick<UserRecord, "id" | "role" | "status">,
  publicId: string,
  chapterIndex: number,
  db?: DatabaseSync
): ReturnType<typeof getBookTxtChapter> {
  const conn = db ?? getDb();
  const book = getBookByPublicId(publicId, conn);
  if (!book) {
    return { status: "not_found" };
  }
  return getBookTxtChapter(user, book.id, chapterIndex, conn);
}

export function getBookFileForUserByPublicId(
  user: Pick<UserRecord, "id" | "role" | "status">,
  publicId: string,
  db?: DatabaseSync
): ReturnType<typeof getBookFileForUser> {
  const conn = db ?? getDb();
  const book = getBookByPublicId(publicId, conn);
  if (!book) {
    return { status: "not_found" };
  }
  return getBookFileForUser(user, book.id, conn);
}

export interface BookHashDuplicateMatch {
  bookId: number;
  title: string;
  author: string;
  visibility: BookVisibility;
  publishRequestStatus: PublishRequestStatus;
}

export function findBookByFileHash(
  fileHash: string,
  db?: DatabaseSync
): BookRecord | null {
  const normalized = fileHash.trim().toLowerCase();
  if (!normalized) return null;
  const conn = db ?? getDb();

  const direct = conn
    .prepare(
      `SELECT * FROM books
       WHERE LOWER(file_hash) = ?
       ORDER BY CASE visibility WHEN 'PUBLIC' THEN 0 WHEN 'RESTRICTED' THEN 1 ELSE 2 END, id ASC
       LIMIT 1`
    )
    .get(normalized) as unknown as BookRecord | undefined;
  if (direct) return direct;

  // Lazily backfill legacy books created before file_hash was populated
  const legacyRows = conn
    .prepare("SELECT id, file_path FROM books WHERE file_hash IS NULL OR file_hash = ''")
    .all() as { id: number; file_path: string }[];

  let matchedId: number | null = null;
  for (const row of legacyRows) {
    let resolved: string;
    try {
      resolved = resolveBookFilePath(row.file_path);
    } catch {
      continue;
    }
    const computed = computeFileHash(resolved);
    if (!computed) continue;
    conn
      .prepare("UPDATE books SET file_hash = ? WHERE id = ? AND (file_hash IS NULL OR file_hash = '')")
      .run(computed, row.id);
    if (computed.toLowerCase() === normalized && matchedId === null) {
      matchedId = row.id;
    }
  }

  if (matchedId === null) return null;
  return (
    (conn
      .prepare("SELECT * FROM books WHERE id = ?")
      .get(matchedId) as unknown as BookRecord | undefined) ?? null
  );
}

export function inspectDuplicateBookForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  fileHash: string,
  db?: DatabaseSync
): (BookHashDuplicateMatch & { alreadyAccessible: boolean }) | null {
  const conn = db ?? getDb();
  const existing = findBookByFileHash(fileHash, conn);
  if (!existing) return null;

  const alreadyAccessible =
    existing.visibility === "PUBLIC" ||
    canUserAccessBookById(user, existing.id, conn).allowed;

  return {
    bookId: existing.id,
    title: existing.title,
    author: existing.author,
    visibility: existing.visibility,
    publishRequestStatus: existing.publish_request_status ?? "NONE",
    alreadyAccessible,
  };
}

export interface UploadReaderBookInput {
  user: Pick<UserRecord, "id" | "role" | "status">;
  fileBuffer: Buffer;
  fileExt: string;
  format: BookFormat;
  title?: string;
  author?: string;
  publisher?: string | null;
  publishDate?: string | null;
  isbn?: string | null;
  summary?: string | null;
  tags?: string[];
  coverBuffer?: Buffer | null;
  coverExt?: string;
  requestPublic?: boolean;
  shelfStatus?: ShelfStatus;
}

export interface UploadReaderBookResult {
  book: BookItem;
  outcome:
    | "created"
    | "linked_restricted"
    | "existing_public"
    | "already_accessible";
  addedVisibility: boolean;
  publicRequested: boolean;
  message: string;
}

function addBookToUserShelfIfMissing(
  userId: number,
  bookId: number,
  status: ShelfStatus,
  conn: DatabaseSync
): void {
  const ts = nowIso();
  conn
    .prepare(
      `INSERT INTO shelf_items (user_id, book_id, status, added_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, book_id) DO NOTHING`
    )
    .run(userId, bookId, status, ts, ts);
}

function finalizeLinkedBookForUploader(
  input: {
    user: Pick<UserRecord, "id" | "role" | "status">;
    requestPublic: boolean;
    shelfStatus: ShelfStatus;
  },
  existing: BookRecord,
  conn: DatabaseSync
): UploadReaderBookResult {
  const ts = nowIso();
  let outcome: UploadReaderBookResult["outcome"];
  let addedVisibility = false;
  let publicRequested = false;

  withTransaction(conn, () => {
    if (existing.visibility === "PUBLIC") {
      outcome = "existing_public";
    } else {
      const existingAccess = conn
        .prepare(
          "SELECT 1 AS ok FROM book_user_access WHERE book_id = ? AND user_id = ? LIMIT 1"
        )
        .get(existing.id, input.user.id) as { ok: number } | undefined;

      if (existing.visibility === "PRIVATE") {
        // Upgrade PRIVATE -> RESTRICTED so the new user (and original non-admin uploader if any) can be granted visibility
        conn
          .prepare("UPDATE books SET visibility = 'RESTRICTED', updated_at = ? WHERE id = ?")
          .run(ts, existing.id);
        if (
          existing.uploaded_by !== null &&
          existing.uploaded_by !== input.user.id
        ) {
          const origOwner = conn
            .prepare("SELECT id, role FROM users WHERE id = ?")
            .get(existing.uploaded_by) as { id: number; role: string } | undefined;
          if (origOwner && origOwner.role !== "ADMIN") {
            conn
              .prepare(
                "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
              )
              .run(existing.id, origOwner.id, ts);
          }
        }
        conn
          .prepare(
            "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
          )
          .run(existing.id, input.user.id, ts);
        addedVisibility = true;
        outcome = "linked_restricted";
      } else {
        if (!existingAccess) {
          conn
            .prepare(
              "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
            )
            .run(existing.id, input.user.id, ts);
          addedVisibility = true;
          outcome = "linked_restricted";
        } else {
          addedVisibility = false;
          outcome = "already_accessible";
        }
      }

      if (input.requestPublic && existing.publish_request_status !== "PENDING") {
        conn
          .prepare(
            `UPDATE books
             SET publish_request_status = 'PENDING',
                 publish_requested_by = ?,
                 publish_requested_at = ?,
                 publish_reviewed_by = NULL,
                 publish_reviewed_at = NULL,
                 publish_review_note = NULL,
                 updated_at = ?
             WHERE id = ?`
          )
          .run(input.user.id, ts, ts, existing.id);
        publicRequested = true;
      }
    }

    addBookToUserShelfIfMissing(input.user.id, existing.id, input.shelfStatus, conn);
  });

  const detail = getBookDetailForUser(input.user, existing.id, conn);
  if (detail.status !== "ok") {
    throw new Error("关联书籍后读取失败");
  }

  const titleLabel = `《${detail.book.title}》`;
  let message: string;
  if (outcome! === "existing_public") {
    message = `书库中已存在相同文件的公开书籍${titleLabel}，已为您加入书架`;
  } else if (outcome! === "linked_restricted") {
    message = publicRequested
      ? `检测到相同文件的非公开书籍${titleLabel}，已为您新增可见权限并加入书架，同时已提交公开审核申请`
      : `检测到相同文件的非公开书籍${titleLabel}，已为您新增可见权限并加入书架`;
  } else {
    message = publicRequested
      ? `您已存在相同文件的书籍${titleLabel}，未重复上传，已为您提交公开审核申请`
      : `您已存在相同文件的书籍${titleLabel}，未重复上传`;
  }

  return {
    book: detail.book,
    outcome: outcome!,
    addedVisibility,
    publicRequested,
    message,
  };
}

export async function uploadReaderBook(
  input: UploadReaderBookInput,
  db?: DatabaseSync
): Promise<UploadReaderBookResult> {
  const conn = db ?? getDb();
  const shelfStatus: ShelfStatus =
    input.shelfStatus && SHELF_STATUSES.includes(input.shelfStatus)
      ? input.shelfStatus
      : "WANT_TO_READ";
  const requestPublic = input.requestPublic === true;
  const fileHash = computeBufferHash(input.fileBuffer);

  const preExisting = findBookByFileHash(fileHash, conn);
  if (preExisting) {
    return finalizeLinkedBookForUploader(
      { user: input.user, requestPublic, shelfStatus },
      preExisting,
      conn
    );
  }

  let parsedMeta: {
    title?: string;
    author?: string;
    summary?: string;
    publisher?: string;
    publishDate?: string;
    isbn?: string;
    coverBuffer?: Buffer;
    coverExt?: string;
  } = {};

  try {
    if (input.format === "TXT") {
      parsedMeta = parseTxtMetadataOnly(input.fileBuffer, input.title);
    } else {
      const parsed = await parseEbookBuffer(input.format, input.fileBuffer);
      parsedMeta = parsed.metadata ?? {
        title:
          parsed.title !== "未命名文档" && parsed.title !== "未命名 PDF"
            ? parsed.title
            : undefined,
        author: parsed.author !== "未知作者" ? parsed.author : undefined,
      };
    }
  } catch (err) {
    throw new Error(
      `解析电子书文件失败：${err instanceof Error ? err.message : "文件损坏或格式不符"}`
    );
  }

  const savedFile = saveBookBuffer(input.fileBuffer, input.fileExt);

  let coverPath: string | null = null;
  let coverSource: "UPLOAD" | "EPUB" | "GENERATED" = "GENERATED";
  if (input.coverBuffer && input.coverBuffer.length > 0) {
    coverPath = saveCoverBuffer(input.coverBuffer, input.coverExt || "png");
    coverSource = "UPLOAD";
  } else if (parsedMeta.coverBuffer && parsedMeta.coverBuffer.length > 0) {
    const rawCoverExt = parsedMeta.coverExt || "png";
    coverPath = saveCoverBuffer(
      parsedMeta.coverBuffer,
      validateRasterCoverFile(`cover.${rawCoverExt}`).valid ? rawCoverExt : "png"
    );
    coverSource = "EPUB";
  }

  const title =
    input.title?.trim() || parsedMeta.title?.trim() || "未命名书籍";
  const author = input.author?.trim() || parsedMeta.author?.trim() || "未知作者";

  try {
    // Re-check in case another concurrent upload created the same file hash
    const concurrentMatch = findBookByFileHash(fileHash, conn);
    if (concurrentMatch) {
      deleteBookFile(savedFile.relativePath);
      if (coverPath) deleteCoverFile(coverPath);
      return finalizeLinkedBookForUploader(
        { user: input.user, requestPublic, shelfStatus },
        concurrentMatch,
        conn
      );
    }

    const ts = nowIso();
    const book = createBookRecord(
      {
        title,
        author,
        publisher: input.publisher?.trim() || parsedMeta.publisher || null,
        publishDate: input.publishDate?.trim() || parsedMeta.publishDate || null,
        isbn: input.isbn?.trim() || parsedMeta.isbn || null,
        summary: input.summary?.trim() || parsedMeta.summary || null,
        format: input.format,
        readStatus: "UNREAD",
        tags: parseTagsInput(input.tags),
        filePath: savedFile.relativePath,
        fileSize: savedFile.fileSize,
        fileHash,
        fileFingerprint: computeBufferFingerprint(input.fileBuffer),
        coverPath,
        coverSource,
        visibility: "RESTRICTED",
        allowedUserIds: [input.user.id],
        uploadedBy: input.user.id,
        publishRequestStatus: requestPublic ? "PENDING" : "NONE",
        publishRequestedBy: requestPublic ? input.user.id : null,
        publishRequestedAt: requestPublic ? ts : null,
      },
      conn
    );

    withTransaction(conn, () => {
      addBookToUserShelfIfMissing(input.user.id, book.id, shelfStatus, conn);
    });

    const detail = getBookDetailForUser(input.user, book.id, conn);
    const returnedBook = detail.status === "ok" ? detail.book : book;

    return {
      book: returnedBook,
      outcome: "created",
      addedVisibility: true,
      publicRequested: requestPublic,
      message: requestPublic
        ? `上传成功！《${returnedBook.title}》已加入您的书架并提交公开申请，待管理员审核`
        : `上传成功！《${returnedBook.title}》已加入您的书架（仅自己可见）`,
    };
  } catch (err) {
    deleteBookFile(savedFile.relativePath);
    if (coverPath) deleteCoverFile(coverPath);
    throw err;
  }
}

export function requestBookPublic(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync
): BookItem {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists || !access.book) {
    throw new Error("书籍不存在");
  }
  if (!access.allowed) {
    throw new Error("您暂无权限操作此书");
  }
  if (access.book.visibility === "PUBLIC") {
    throw new Error("该书籍已经是公开书籍");
  }

  const ts = nowIso();
  conn
    .prepare(
      `UPDATE books
       SET publish_request_status = 'PENDING',
           publish_requested_by = ?,
           publish_requested_at = ?,
           publish_reviewed_by = NULL,
           publish_reviewed_at = NULL,
           publish_review_note = NULL,
           updated_at = ?
       WHERE id = ?`
    )
    .run(user.id, ts, ts, bookId);

  const detail = getBookDetailForUser(user, bookId, conn);
  if (detail.status !== "ok") {
    throw new Error("更新公开申请状态失败");
  }
  return detail.book;
}

export function cancelBookPublicRequest(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync
): BookItem {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists || !access.book) {
    throw new Error("书籍不存在");
  }
  if (!access.allowed) {
    throw new Error("您暂无权限操作此书");
  }
  if (access.book.publish_request_status !== "PENDING") {
    throw new Error("该书籍当前没有待审核的公开申请");
  }
  if (
    user.role !== "ADMIN" &&
    access.book.publish_requested_by !== user.id
  ) {
    throw new Error("只能撤回本人提交的公开申请");
  }

  const ts = nowIso();
  conn
    .prepare(
      `UPDATE books
       SET publish_request_status = 'NONE',
           publish_requested_by = NULL,
           publish_requested_at = NULL,
           publish_reviewed_by = NULL,
           publish_reviewed_at = NULL,
           publish_review_note = NULL,
           updated_at = ?
       WHERE id = ?`
    )
    .run(ts, bookId);

  const detail = getBookDetailForUser(user, bookId, conn);
  if (detail.status !== "ok") {
    throw new Error("撤回公开申请失败");
  }
  return detail.book;
}

export function reviewBookPublicRequest(
  adminUser: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  action: "approve" | "reject",
  note?: string | null,
  db?: DatabaseSync
): BookItem {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT * FROM books WHERE id = ?")
    .get(bookId) as unknown as BookRecord | undefined;
  if (!existing) {
    throw new Error("书籍不存在");
  }

  const ts = nowIso();
  const cleanNote = note?.trim() || null;

  if (action === "approve") {
    conn
      .prepare(
        `UPDATE books
         SET visibility = 'PUBLIC',
             publish_request_status = 'APPROVED',
             publish_reviewed_by = ?,
             publish_reviewed_at = ?,
             publish_review_note = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(adminUser.id, ts, cleanNote, ts, bookId);
  } else {
    conn
      .prepare(
        `UPDATE books
         SET publish_request_status = 'REJECTED',
             publish_reviewed_by = ?,
             publish_reviewed_at = ?,
             publish_review_note = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(adminUser.id, ts, cleanNote, ts, bookId);
  }

  const detail = getBookDetailForUser(adminUser, bookId, conn);
  if (detail.status !== "ok") {
    throw new Error("审核书籍公开申请后读取失败");
  }
  return detail.book;
}

export function getPendingPublishRequestCount(db?: DatabaseSync): number {
  const conn = db ?? getDb();
  const row = conn
    .prepare(
      "SELECT COUNT(*) AS cnt FROM books WHERE publish_request_status = 'PENDING'"
    )
    .get() as { cnt: number };
  return Number(row.cnt);
}

export function getOrCreateBookShareToken(
  bookId: number,
  db?: DatabaseSync,
  reset = false
): string {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT share_token FROM books WHERE id = ?")
    .get(bookId) as { share_token: string | null } | undefined;
  if (!existing) {
    throw new Error("书籍不存在");
  }
  if (!reset && existing.share_token && existing.share_token.trim()) {
    return existing.share_token;
  }
  const token = crypto.randomBytes(16).toString("hex");
  conn
    .prepare("UPDATE books SET share_token = ?, updated_at = ? WHERE id = ?")
    .run(token, nowIso(), bookId);
  return token;
}

export type ClaimBookShareResult =
  | { status: "not_found" }
  | { status: "invalid_token" }
  | {
      status: "ok";
      book: BookItem;
      granted: boolean;
      alreadyAccessible: boolean;
    };

export function claimBookShareForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  publicId: string,
  token: string,
  db?: DatabaseSync
): ClaimBookShareResult {
  const conn = db ?? getDb();
  const book = getBookByPublicId(publicId, conn);
  if (!book) {
    return { status: "not_found" };
  }

  if (book.visibility === "PUBLIC") {
    const detail = getBookDetailForUser(user, book.id, conn);
    if (detail.status !== "ok") return { status: "not_found" };
    return {
      status: "ok",
      book: detail.book,
      granted: false,
      alreadyAccessible: true,
    };
  }

  const cleanToken = token.trim();
  if (!cleanToken || !book.share_token || book.share_token !== cleanToken) {
    return { status: "invalid_token" };
  }

  const existingAccess = canUserAccessBookById(user, book.id, conn).allowed;
  if (!existingAccess) {
    const ts = nowIso();
    withTransaction(conn, () => {
      if (book.visibility === "PRIVATE") {
        conn
          .prepare(
            "UPDATE books SET visibility = 'RESTRICTED', updated_at = ? WHERE id = ?"
          )
          .run(ts, book.id);
        if (book.uploaded_by !== null && book.uploaded_by !== user.id) {
          const origOwner = conn
            .prepare("SELECT id, role FROM users WHERE id = ?")
            .get(book.uploaded_by) as { id: number; role: string } | undefined;
          if (origOwner && origOwner.role !== "ADMIN") {
            conn
              .prepare(
                "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
              )
              .run(book.id, origOwner.id, ts);
          }
        }
      }
      conn
        .prepare(
          "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
        )
        .run(book.id, user.id, ts);
      addBookToUserShelfIfMissing(user.id, book.id, "WANT_TO_READ", conn);
    });
  }

  const detail = getBookDetailForUser(user, book.id, conn);
  if (detail.status !== "ok") {
    throw new Error("激活分享书籍权限失败");
  }
  return {
    status: "ok",
    book: detail.book,
    granted: !existingAccess,
    alreadyAccessible: existingAccess,
  };
}
