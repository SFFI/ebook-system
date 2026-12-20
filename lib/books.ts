import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getDescendantCategoryIds } from "./categories";
import { getDb, nowIso, withTransaction } from "./db";
import { canUserAccessBookById, getAccessibleBookIdsForUser } from "./permissions";
import { parseEbookBuffer } from "./parsers";
import type {
  BookFormat,
  BookItem,
  BookReadStatus,
  BookRecord,
  BookVisibility,
  ParsedEbookContent,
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
} from "./types";
import {
  deleteBookFile,
  deleteCoverFile,
  getMimeType,
  resolveBookFilePath,
} from "./storage";

interface RawBookJoinRow extends BookRecord {
  category_name: string | null;
  series_title: string | null;
  allowed_user_count?: number;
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

export function mapBookRowToItem(row: RawBookJoinRow): BookItem {
  return {
    id: row.id,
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
    coverUrl: row.cover_path,
    coverSource: row.cover_source,
    visibility: row.visibility,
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
    s.title AS series_title
  FROM books b
  LEFT JOIN categories c ON c.id = b.category_id
  LEFT JOIN series s ON s.id = b.series_id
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

  if (rows.length > 0) {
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
): { books: BookItem[]; total: number; allTags: string[] } {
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
  const page =
    filters.page && filters.page > 0 ? Math.floor(filters.page) : 1;
  const pageSize =
    filters.pageSize && filters.pageSize > 0
      ? Math.min(200, Math.floor(filters.pageSize))
      : total || 1;
  const start = (page - 1) * pageSize;
  const paged =
    filters.page !== undefined || filters.pageSize !== undefined
      ? filtered.slice(start, start + pageSize)
      : filtered;

  return {
    books: paged.map(mapBookRowToItem),
    total,
    allTags,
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

  const shelfRow = conn
    .prepare("SELECT status FROM shelf_items WHERE user_id = ? AND book_id = ?")
    .get(user.id, bookId) as { status: ShelfStatus } | undefined;

  const progRow = conn
    .prepare(
      "SELECT progress_percent, last_read_at FROM reading_progress WHERE user_id = ? AND book_id = ?"
    )
    .get(user.id, bookId) as
    | { progress_percent: number; last_read_at: string }
    | undefined;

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

  const noteRows = conn
    .prepare(
      `SELECT * FROM reading_notes
       WHERE user_id = ? AND book_id = ?
       ORDER BY created_at DESC`
    )
    .all(user.id, bookId) as unknown as ReadingNoteRecord[];

  const notes: ReadingNoteItem[] = noteRows.map((n) => ({
    id: n.id,
    bookId: n.book_id,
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

  const bookId = withTransaction(conn, () => {
    const res = conn
      .prepare(
        `INSERT INTO books (
          title, subtitle, author, rating, publisher, publish_date, isbn,
          format, read_status, tags_json, category_id, series_id, series_order,
          summary, file_path, file_size, file_hash, file_fingerprint, cover_path, cover_source, visibility,
          uploaded_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
             visibility = ?, updated_at = ?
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
    conn
      .prepare("UPDATE books SET visibility = ?, updated_at = ? WHERE id = ?")
      .run(visibility, nowIso(), bookId);

    conn.prepare("DELETE FROM book_user_access WHERE book_id = ?").run(bookId);

    if (visibility !== "RESTRICTED") {
      return [];
    }

    const validUsers = new Set(
      (conn.prepare("SELECT id FROM users").all() as { id: number }[]).map(
        (u) => u.id
      )
    );
    const ts = nowIso();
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

const contentCache = new Map<number, CachedContentEntry>();
const MAX_CONTENT_CACHE = 50;

export function clearBookContentCache(bookId?: number): void {
  if (bookId !== undefined) {
    contentCache.delete(bookId);
  } else {
    contentCache.clear();
  }
}

export async function getBookReaderPayload(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync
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
  const fileUrl = `/api/books/${bookId}/file`;
  const cacheKey = `${bookRow.id}:${bookRow.updated_at}:${bookRow.file_path}:${bookRow.format}`;

  let parsedContent: ParsedEbookContent;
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

  const progRow = conn
    .prepare(
      "SELECT progress_percent, location_json, last_read_at FROM reading_progress WHERE user_id = ? AND book_id = ?"
    )
    .get(user.id, bookId) as
    | { progress_percent: number; location_json: string; last_read_at: string }
    | undefined;

  return {
    status: "ok",
    book: detail.book,
    content: parsedContent,
    fileUrl,
    progress: {
      progressPercent: progRow ? Number(progRow.progress_percent) : 0,
      location: progRow ? safeParseLocation(progRow.location_json) : {},
      lastReadAt: progRow?.last_read_at ?? null,
    },
    notes: detail.notes,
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
