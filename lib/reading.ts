import type { DatabaseSync } from "node:sqlite";
import { getDb, nowIso, withTransaction } from "./db";
import { canUserAccessBookById, getAccessibleBookIdsForUser } from "./permissions";
import { getBookDetailForUser, listBooksForUser, mapBookRowToItem } from "./books";
import type {
  BookFormat,
  BookItem,
  NoteColor,
  NoteType,
  ReadingLocation,
  ReadingNoteItem,
  ReadingNoteRecord,
  ShelfItemRecord,
  ShelfStatus,
  UserRecord,
} from "./types";
import { NOTE_COLORS, NOTE_TYPES, SHELF_STATUSES } from "./types";

export interface ShelfBookItem extends BookItem {
  shelfStatus: ShelfStatus;
  shelfAddedAt: string;
  shelfUpdatedAt: string;
}

export function listShelfForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  status?: ShelfStatus,
  db?: DatabaseSync
): ShelfBookItem[] {
  if (user.id <= 0) {
    return [];
  }
  const conn = db ?? getDb();
  const accessibleIds = getAccessibleBookIdsForUser(user, conn);
  if (accessibleIds !== null && accessibleIds.length === 0) {
    return [];
  }

  const conditions: string[] = ["si.user_id = ?"];
  const params: unknown[] = [user.id];

  if (accessibleIds !== null) {
    conditions.push(`si.book_id IN (${accessibleIds.map(() => "?").join(", ")})`);
    params.push(...accessibleIds);
  }
  if (status && SHELF_STATUSES.includes(status)) {
    conditions.push("si.status = ?");
    params.push(status);
  }

  const rows = conn
    .prepare(
      `SELECT
        b.*,
        c.name AS category_name,
        s.title AS series_title,
        u.display_name AS uploader_name,
        si.status AS shelf_status,
        si.added_at AS shelf_added_at,
        si.updated_at AS shelf_updated_at,
        rp.progress_percent AS progress_percent,
        rp.last_read_at AS last_read_at
      FROM shelf_items si
      INNER JOIN books b ON b.id = si.book_id
      LEFT JOIN categories c ON c.id = b.category_id
      LEFT JOIN series s ON s.id = b.series_id
      LEFT JOIN users u ON u.id = b.uploaded_by
      LEFT JOIN reading_progress rp ON rp.book_id = b.id AND rp.user_id = si.user_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY si.updated_at DESC`
    )
    .all(...(params as import("node:sqlite").SQLInputValue[])) as unknown as Array<
    Parameters<typeof mapBookRowToItem>[0] & {
      shelf_added_at: string;
      shelf_updated_at: string;
    }
  >;

  return rows.map((row) => ({
    ...mapBookRowToItem(row),
    shelfStatus: row.shelf_status ?? "WANT_TO_READ",
    shelfAddedAt: row.shelf_added_at,
    shelfUpdatedAt: row.shelf_updated_at,
  }));
}

export function upsertShelfItem(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  status: ShelfStatus = "WANT_TO_READ",
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; item: ShelfItemRecord } {
  const conn = db ?? getDb();
  if (!SHELF_STATUSES.includes(status)) {
    throw new Error("无效的书架状态");
  }

  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists) return { status: "not_found" };
  if (!access.allowed) return { status: "forbidden" };

  const ts = nowIso();
  conn
    .prepare(
      `INSERT INTO shelf_items (user_id, book_id, status, added_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, book_id) DO UPDATE SET
         status = excluded.status,
         updated_at = excluded.updated_at`
    )
    .run(user.id, bookId, status, ts, ts);

  const item = conn
    .prepare("SELECT * FROM shelf_items WHERE user_id = ? AND book_id = ?")
    .get(user.id, bookId) as unknown as ShelfItemRecord;

  return { status: "ok", item };
}

export function updateShelfStatus(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  status: ShelfStatus,
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; item: ShelfItemRecord } {
  const conn = db ?? getDb();
  if (!SHELF_STATUSES.includes(status)) {
    throw new Error("无效的书架状态");
  }

  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists) return { status: "not_found" };
  if (!access.allowed) return { status: "forbidden" };

  const existing = conn
    .prepare("SELECT * FROM shelf_items WHERE user_id = ? AND book_id = ?")
    .get(user.id, bookId) as unknown as ShelfItemRecord | undefined;

  if (!existing) {
    return { status: "not_found" };
  }

  const updatedAt = nowIso();
  conn
    .prepare("UPDATE shelf_items SET status = ?, updated_at = ? WHERE user_id = ? AND book_id = ?")
    .run(status, updatedAt, user.id, bookId);

  return {
    status: "ok",
    item: { ...existing, status, updated_at: updatedAt },
  };
}

export function removeFromShelf(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync
): "removed" | "forbidden" | "not_found" {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists) return "not_found";
  if (!access.allowed) return "forbidden";

  const res = conn
    .prepare("DELETE FROM shelf_items WHERE user_id = ? AND book_id = ?")
    .run(user.id, bookId);
  return Number(res.changes) > 0 ? "removed" : "not_found";
}

export function listProgressForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  db?: DatabaseSync
): Array<{
  book: BookItem;
  progressPercent: number;
  location: ReadingLocation;
  lastReadAt: string;
}> {
  if (user.id <= 0) {
    return [];
  }
  const conn = db ?? getDb();
  const accessibleIds = getAccessibleBookIdsForUser(user, conn);
  if (accessibleIds !== null && accessibleIds.length === 0) {
    return [];
  }

  const idsClause =
    accessibleIds !== null
      ? `AND rp.book_id IN (${accessibleIds.map(() => "?").join(", ")})`
      : "";
  const params = accessibleIds !== null ? [user.id, ...accessibleIds] : [user.id];

  const rows = conn
    .prepare(
      `SELECT
        b.*,
        c.name AS category_name,
        s.title AS series_title,
        si.status AS shelf_status,
        rp.progress_percent AS progress_percent,
        rp.location_json AS location_json,
        rp.last_read_at AS last_read_at
      FROM reading_progress rp
      INNER JOIN books b ON b.id = rp.book_id
      LEFT JOIN categories c ON c.id = b.category_id
      LEFT JOIN series s ON s.id = b.series_id
      LEFT JOIN shelf_items si ON si.book_id = b.id AND si.user_id = rp.user_id
      WHERE rp.user_id = ? ${idsClause}
      ORDER BY rp.last_read_at DESC`
    )
    .all(...params) as unknown as Array<
    Parameters<typeof mapBookRowToItem>[0] & { location_json: string }
  >;

  return rows.map((row) => ({
    book: mapBookRowToItem(row),
    progressPercent: Number(row.progress_percent ?? 0),
    location: (() => {
      try {
        return JSON.parse(row.location_json || "{}") as ReadingLocation;
      } catch {
        return {};
      }
    })(),
    lastReadAt: row.last_read_at ?? row.updated_at,
  }));
}

export function upsertReadingProgress(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  progressPercent: number,
  location: ReadingLocation = {},
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | {
      status: "ok";
      progress: {
        bookId: number;
        progressPercent: number;
        location: ReadingLocation;
        lastReadAt: string;
      };
    } {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, bookId, conn);
  if (!access.exists) return { status: "not_found" };
  if (!access.allowed) return { status: "forbidden" };

  const clamped = Math.max(0, Math.min(100, Math.round(progressPercent)));
  const ts = nowIso();

  withTransaction(conn, () => {
    conn
      .prepare(
        `INSERT INTO reading_progress (user_id, book_id, progress_percent, location_json, last_read_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, book_id) DO UPDATE SET
           progress_percent = excluded.progress_percent,
           location_json = excluded.location_json,
           last_read_at = excluded.last_read_at`
      )
      .run(user.id, bookId, clamped, JSON.stringify(location ?? {}), ts);

    // Automatically promote WANT_TO_READ shelf item to READING on first read
    conn
      .prepare(
        `UPDATE shelf_items
         SET status = 'READING', updated_at = ?
         WHERE user_id = ? AND book_id = ? AND status = 'WANT_TO_READ'`
      )
      .run(ts, user.id, bookId);
  });

  return {
    status: "ok",
    progress: {
      bookId,
      progressPercent: clamped,
      location: location ?? {},
      lastReadAt: ts,
    },
  };
}

export function listNotesForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  filters?: { bookId?: number; type?: NoteType },
  db?: DatabaseSync
): ReadingNoteItem[] {
  if (user.id <= 0) {
    return [];
  }
  const conn = db ?? getDb();
  const accessibleIds = getAccessibleBookIdsForUser(user, conn);
  if (accessibleIds !== null && accessibleIds.length === 0) {
    return [];
  }

  const conditions = ["n.user_id = ?"];
  const params: import("node:sqlite").SQLInputValue[] = [user.id];

  if (accessibleIds !== null) {
    conditions.push(`n.book_id IN (${accessibleIds.map(() => "?").join(", ")})`);
    params.push(...accessibleIds);
  }
  if (filters?.bookId) {
    conditions.push("n.book_id = ?");
    params.push(filters.bookId);
  }
  if (filters?.type && NOTE_TYPES.includes(filters.type)) {
    conditions.push("n.type = ?");
    params.push(filters.type);
  }

  const rows = conn
    .prepare(
      `SELECT
        n.*,
        b.public_id AS book_public_id,
        b.title AS book_title,
        b.author AS book_author
      FROM reading_notes n
      INNER JOIN books b ON b.id = n.book_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY n.updated_at DESC, n.id DESC`
    )
    .all(...params) as unknown as Array<
    ReadingNoteRecord & {
      book_public_id: string;
      book_title: string;
      book_author: string;
    }
  >;

  return rows.map((n) => ({
    id: n.id,
    bookId: n.book_id,
    bookPublicId: n.book_public_id,
    bookTitle: n.book_title,
    bookAuthor: n.book_author,
    type: n.type,
    location: (() => {
      try {
        return JSON.parse(n.location_json || "{}") as ReadingLocation;
      } catch {
        return {};
      }
    })(),
    selectedText: n.selected_text,
    content: n.content,
    color: n.color,
    createdAt: n.created_at,
    updatedAt: n.updated_at,
  }));
}

export function createReadingNote(
  user: Pick<UserRecord, "id" | "role" | "status">,
  input: {
    bookId: number;
    type?: NoteType;
    location?: ReadingLocation;
    selectedText?: string | null;
    content: string;
    color?: NoteColor;
  },
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; note: ReadingNoteItem } {
  const conn = db ?? getDb();
  const access = canUserAccessBookById(user, input.bookId, conn);
  if (!access.exists || !access.book) return { status: "not_found" };
  if (!access.allowed) return { status: "forbidden" };

  const content = input.content.trim();
  if (!content) throw new Error("笔记内容不能为空");

  const type: NoteType =
    input.type && NOTE_TYPES.includes(input.type) ? input.type : "NOTE";
  const color: NoteColor =
    input.color && NOTE_COLORS.includes(input.color) ? input.color : "YELLOW";
  const selectedText = input.selectedText?.trim() || null;
  const location = input.location ?? {};
  const ts = nowIso();

  const res = conn
    .prepare(
      `INSERT INTO reading_notes (
        user_id, book_id, type, location_json, selected_text, content, color, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      user.id,
      input.bookId,
      type,
      JSON.stringify(location),
      selectedText,
      content,
      color,
      ts,
      ts
    );

  return {
    status: "ok",
    note: {
      id: Number(res.lastInsertRowid),
      bookId: input.bookId,
      bookPublicId: access.book.public_id,
      bookTitle: access.book.title,
      bookAuthor: access.book.author,
      type,
      location,
      selectedText,
      content,
      color,
      createdAt: ts,
      updatedAt: ts,
    },
  };
}

export function updateReadingNote(
  user: Pick<UserRecord, "id" | "role" | "status">,
  noteId: number,
  input: {
    type?: NoteType;
    content?: string;
    color?: NoteColor;
    selectedText?: string | null;
    location?: ReadingLocation;
  },
  db?: DatabaseSync
):
  | { status: "not_found" }
  | { status: "forbidden" }
  | { status: "ok"; note: ReadingNoteItem } {
  const conn = db ?? getDb();
  const existing = conn
    .prepare(
      `SELECT n.*, b.public_id AS book_public_id, b.title AS book_title, b.author AS book_author
       FROM reading_notes n
       INNER JOIN books b ON b.id = n.book_id
       WHERE n.id = ? AND n.user_id = ?`
    )
    .get(noteId, user.id) as
    | (ReadingNoteRecord & {
        book_public_id: string;
        book_title: string;
        book_author: string;
      })
    | undefined;

  if (!existing) return { status: "not_found" };

  const access = canUserAccessBookById(user, existing.book_id, conn);
  if (!access.allowed) return { status: "forbidden" };

  const nextType = input.type && NOTE_TYPES.includes(input.type) ? input.type : existing.type;
  const nextContent =
    input.content !== undefined ? input.content.trim() : existing.content;
  if (!nextContent) throw new Error("笔记内容不能为空");

  const nextColor =
    input.color && NOTE_COLORS.includes(input.color) ? input.color : existing.color;
  const nextSelectedText =
    input.selectedText !== undefined
      ? input.selectedText?.trim() || null
      : existing.selected_text;
  const nextLocation =
    input.location !== undefined
      ? input.location
      : (() => {
          try {
            return JSON.parse(existing.location_json || "{}") as ReadingLocation;
          } catch {
            return {};
          }
        })();

  const updatedAt = nowIso();
  conn
    .prepare(
      `UPDATE reading_notes
       SET type = ?, content = ?, color = ?, selected_text = ?, location_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(
      nextType,
      nextContent,
      nextColor,
      nextSelectedText,
      JSON.stringify(nextLocation),
      updatedAt,
      noteId,
      user.id
    );

  return {
    status: "ok",
    note: {
      id: existing.id,
      bookId: existing.book_id,
      bookPublicId: existing.book_public_id,
      bookTitle: existing.book_title,
      bookAuthor: existing.book_author,
      type: nextType,
      location: nextLocation,
      selectedText: nextSelectedText,
      content: nextContent,
      color: nextColor,
      createdAt: existing.created_at,
      updatedAt,
    },
  };
}

export function deleteReadingNote(
  user: Pick<UserRecord, "id" | "role" | "status">,
  noteId: number,
  db?: DatabaseSync
): boolean {
  const conn = db ?? getDb();
  const res = conn
    .prepare("DELETE FROM reading_notes WHERE id = ? AND user_id = ?")
    .run(noteId, user.id);
  return Number(res.changes) > 0;
}

export function getAdminDashboardStats(db?: DatabaseSync) {
  const conn = db ?? getDb();

  const totalBooks = Number(
    (conn.prepare("SELECT COUNT(*) AS cnt FROM books").get() as { cnt: number }).cnt
  );
  const visibilityRows = conn
    .prepare("SELECT visibility, COUNT(*) AS cnt FROM books GROUP BY visibility")
    .all() as { visibility: string; cnt: number }[];
  const visibilityCounts = { PUBLIC: 0, RESTRICTED: 0, PRIVATE: 0 };
  for (const r of visibilityRows) {
    if (r.visibility in visibilityCounts) {
      visibilityCounts[r.visibility as keyof typeof visibilityCounts] = Number(r.cnt);
    }
  }

  const formatRows = conn
    .prepare("SELECT format, COUNT(*) AS cnt FROM books GROUP BY format")
    .all() as { format: BookFormat; cnt: number }[];
  const formatCounts: Record<BookFormat, number> = {
    EPUB: 0,
    TXT: 0,
    PDF: 0,
    MD: 0,
    MOBI: 0,
    AZW3: 0,
  };
  for (const r of formatRows) {
    if (r.format in formatCounts) {
      formatCounts[r.format] = Number(r.cnt);
    }
  }

  const totalUsers = Number(
    (conn.prepare("SELECT COUNT(*) AS cnt FROM users").get() as { cnt: number }).cnt
  );
  const activeUsers = Number(
    (
      conn
        .prepare("SELECT COUNT(*) AS cnt FROM users WHERE status = 'ACTIVE'")
        .get() as { cnt: number }
    ).cnt
  );
  const totalSeries = Number(
    (conn.prepare("SELECT COUNT(*) AS cnt FROM series").get() as { cnt: number }).cnt
  );
  const totalCategories = Number(
    (conn.prepare("SELECT COUNT(*) AS cnt FROM categories").get() as { cnt: number }).cnt
  );
  const totalShelfItems = Number(
    (conn.prepare("SELECT COUNT(*) AS cnt FROM shelf_items").get() as { cnt: number })
      .cnt
  );
  const totalReadingSessions = Number(
    (
      conn
        .prepare("SELECT COUNT(*) AS cnt FROM reading_progress")
        .get() as { cnt: number }
    ).cnt
  );

  const adminUser = conn
    .prepare("SELECT id, role, status FROM users WHERE role = 'ADMIN' ORDER BY id ASC LIMIT 1")
    .get() as Pick<UserRecord, "id" | "role" | "status"> | undefined;

  const recentBooks = adminUser
    ? listBooksForUser(adminUser, { sort: "recent", page: 1, pageSize: 6 }, conn)
        .books
    : [];

  const pendingPublishRequests = Number(
    (
      conn
        .prepare(
          "SELECT COUNT(*) AS cnt FROM books WHERE publish_request_status = 'PENDING'"
        )
        .get() as { cnt: number }
    ).cnt
  );

  return {
    totalBooks,
    visibilityCounts,
    pendingPublishRequests,
    formatCounts,
    totalUsers,
    activeUsers,
    totalSeries,
    totalCategories,
    totalShelfItems,
    totalReadingSessions,
    recentBooks,
  };
}

export function getSeriesReadingSummary(
  user: Pick<UserRecord, "id" | "role" | "status">,
  seriesId: number,
  db?: DatabaseSync
): { totalVolumes: number; startedVolumes: number; finishedVolumes: number } {
  const { books } = listBooksForUser(
    user,
    { seriesId, sort: "seriesOrder" },
    db
  );
  const totalVolumes = books.length;
  let startedVolumes = 0;
  let finishedVolumes = 0;
  for (const b of books) {
    if ((b.progressPercent ?? 0) > 0) startedVolumes++;
    if (b.shelfStatus === "FINISHED" || (b.progressPercent ?? 0) >= 98) {
      finishedVolumes++;
    }
  }
  return { totalVolumes, startedVolumes, finishedVolumes };
}

export function getUserBookAccessMatrix(
  userId: number,
  db?: DatabaseSync
): {
  grantedBookIds: number[];
  allBooks: Array<BookItem & { userHasDirectGrant: boolean }>;
} {
  const conn = db ?? getDb();
  const { books } = listBooksForUser(
    { id: userId, role: "ADMIN", status: "ACTIVE" },
    { sort: "recent" },
    conn
  );
  const grantedBookIds = (
    conn
      .prepare(
        "SELECT book_id FROM book_user_access WHERE user_id = ? ORDER BY book_id ASC"
      )
      .all(userId) as { book_id: number }[]
  ).map((r) => r.book_id);
  const grantedSet = new Set(grantedBookIds);

  return {
    grantedBookIds,
    allBooks: books.map((b) => ({
      ...b,
      userHasDirectGrant: grantedSet.has(b.id),
    })),
  };
}

// Re-export helper so callers can access single book detail cleanly
export { getBookDetailForUser };
