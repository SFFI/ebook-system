import type { DatabaseSync } from "node:sqlite";
import { getDb, nowIso, withTransaction } from "./db";
import { normalizeSlug } from "./categories";
import { getAccessibleBookIdsForUser } from "./permissions";
import { deleteCoverFile } from "./storage";
import type { SeriesRecord, UserRecord } from "./types";

export interface SeriesSummary {
  id: number;
  title: string;
  slug: string;
  description: string | null;
  coverUrl: string | null;
  publisher: string | null;
  bookCount: number;
  totalBookCount: number;
  createdAt: string;
  updatedAt: string;
}

function ensureUniqueSeriesSlug(
  base: string,
  db: DatabaseSync,
  excludeId?: number
): string {
  const normalized = normalizeSlug(base);
  let candidate = normalized;
  let suffix = 2;

  while (true) {
    const existing = (
      excludeId
        ? db
            .prepare("SELECT id FROM series WHERE slug = ? AND id != ?")
            .get(candidate, excludeId)
        : db.prepare("SELECT id FROM series WHERE slug = ?").get(candidate)
    ) as { id: number } | undefined;

    if (!existing) return candidate;
    candidate = `${normalized}-${suffix++}`;
  }
}

export function listSeriesForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  db?: DatabaseSync
): SeriesSummary[] {
  const conn = db ?? getDb();
  const rows = conn
    .prepare("SELECT * FROM series ORDER BY id DESC")
    .all() as unknown as SeriesRecord[];

  const accessibleIds = getAccessibleBookIdsForUser(user, conn);

  const totalCounts = new Map<number, number>();
  for (const row of conn
    .prepare(
      "SELECT series_id, COUNT(*) AS cnt FROM books WHERE series_id IS NOT NULL GROUP BY series_id"
    )
    .all() as { series_id: number; cnt: number }[]) {
    totalCounts.set(row.series_id, Number(row.cnt));
  }

  const visibleCounts = new Map<number, number>();
  if (accessibleIds === null) {
    for (const [k, v] of totalCounts.entries()) {
      visibleCounts.set(k, v);
    }
  } else if (accessibleIds.length > 0) {
    const placeholders = accessibleIds.map(() => "?").join(", ");
    const counts = conn
      .prepare(
        `SELECT series_id, COUNT(*) AS cnt
         FROM books
         WHERE series_id IS NOT NULL AND id IN (${placeholders})
         GROUP BY series_id`
      )
      .all(...accessibleIds) as { series_id: number; cnt: number }[];
    for (const row of counts) {
      visibleCounts.set(row.series_id, Number(row.cnt));
    }
  }

  return rows
    .map((s) => {
      const bookCount = visibleCounts.get(s.id) ?? 0;
      const totalBookCount = totalCounts.get(s.id) ?? 0;
      // Do not expose private/restricted-only series or hidden counts to non-admin users
      if (user.role !== "ADMIN" && bookCount === 0) {
        return null;
      }
      return {
        id: s.id,
        title: s.title,
        slug: s.slug,
        description: s.description,
        coverUrl: s.cover_path,
        publisher: s.publisher,
        bookCount,
        totalBookCount: user.role === "ADMIN" ? totalBookCount : bookCount,
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      };
    })
    .filter((item): item is SeriesSummary => item !== null);
}

export function getSeriesById(
  seriesId: number,
  db?: DatabaseSync
): SeriesSummary | null {
  const conn = db ?? getDb();
  const s = conn
    .prepare("SELECT * FROM series WHERE id = ?")
    .get(seriesId) as unknown as SeriesRecord | undefined;

  if (!s) return null;

  const totalRow = conn
    .prepare("SELECT COUNT(*) AS cnt FROM books WHERE series_id = ?")
    .get(seriesId) as { cnt: number };

  return {
    id: s.id,
    title: s.title,
    slug: s.slug,
    description: s.description,
    coverUrl: s.cover_path,
    publisher: s.publisher,
    bookCount: Number(totalRow.cnt),
    totalBookCount: Number(totalRow.cnt),
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  };
}

export function createSeries(
  input: {
    title: string;
    slug?: string;
    description?: string | null;
    publisher?: string | null;
    coverPath?: string | null;
  },
  db?: DatabaseSync
): SeriesSummary {
  const conn = db ?? getDb();
  const title = input.title.trim();
  if (!title) {
    throw new Error("丛书名称不能为空");
  }

  const slug = ensureUniqueSeriesSlug(input.slug?.trim() || title, conn);
  const description = input.description?.trim() || null;
  const publisher = input.publisher?.trim() || null;
  const coverPath = input.coverPath || null;
  const ts = nowIso();

  const result = conn
    .prepare(
      `INSERT INTO series (title, slug, description, cover_path, publisher, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(title, slug, description, coverPath, publisher, ts, ts);

  return {
    id: Number(result.lastInsertRowid),
    title,
    slug,
    description,
    coverUrl: coverPath,
    publisher,
    bookCount: 0,
    totalBookCount: 0,
    createdAt: ts,
    updatedAt: ts,
  };
}

export function updateSeries(
  seriesId: number,
  input: {
    title?: string;
    slug?: string;
    description?: string | null;
    publisher?: string | null;
    coverPath?: string | null;
    removeCover?: boolean;
  },
  db?: DatabaseSync
): SeriesSummary {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT * FROM series WHERE id = ?")
    .get(seriesId) as unknown as SeriesRecord | undefined;

  if (!existing) {
    throw new Error("丛书不存在");
  }

  const nextTitle = input.title !== undefined ? input.title.trim() : existing.title;
  if (!nextTitle) {
    throw new Error("丛书名称不能为空");
  }

  const nextSlug =
    input.slug !== undefined && input.slug.trim()
      ? ensureUniqueSeriesSlug(input.slug.trim(), conn, seriesId)
      : input.title !== undefined && input.title.trim() !== existing.title
        ? ensureUniqueSeriesSlug(nextTitle, conn, seriesId)
        : existing.slug;

  const nextDescription =
    input.description !== undefined
      ? input.description?.trim() || null
      : existing.description;

  const nextPublisher =
    input.publisher !== undefined
      ? input.publisher?.trim() || null
      : existing.publisher;

  let coverToDelete: string | null = null;
  let nextCover = existing.cover_path;
  if (input.removeCover) {
    coverToDelete = existing.cover_path;
    nextCover = null;
  }
  if (input.coverPath !== undefined) {
    if (existing.cover_path && existing.cover_path !== input.coverPath) {
      coverToDelete = existing.cover_path;
    }
    nextCover = input.coverPath;
  }

  const updatedAt = nowIso();
  withTransaction(conn, () => {
    conn
      .prepare(
        `UPDATE series
         SET title = ?, slug = ?, description = ?, cover_path = ?, publisher = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextTitle,
        nextSlug,
        nextDescription,
        nextCover,
        nextPublisher,
        updatedAt,
        seriesId
      );
  });

  if (coverToDelete) {
    deleteCoverFile(coverToDelete);
  }

  const totalRow = conn
    .prepare("SELECT COUNT(*) AS cnt FROM books WHERE series_id = ?")
    .get(seriesId) as { cnt: number };

  return {
    id: seriesId,
    title: nextTitle,
    slug: nextSlug,
    description: nextDescription,
    coverUrl: nextCover,
    publisher: nextPublisher,
    bookCount: Number(totalRow.cnt),
    totalBookCount: Number(totalRow.cnt),
    createdAt: existing.created_at,
    updatedAt,
  };
}

export function deleteSeries(seriesId: number, db?: DatabaseSync): void {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT * FROM series WHERE id = ?")
    .get(seriesId) as unknown as SeriesRecord | undefined;

  if (!existing) {
    throw new Error("丛书不存在");
  }

  withTransaction(conn, () => {
    conn
      .prepare(
        "UPDATE books SET series_id = NULL, series_order = NULL WHERE series_id = ?"
      )
      .run(seriesId);
    conn.prepare("DELETE FROM series WHERE id = ?").run(seriesId);
  });

  deleteCoverFile(existing.cover_path);
}

export interface SeriesVolumeAssignment {
  bookId: number;
  seriesOrder: number;
}

export function addBooksToSeriesInOrder(
  seriesId: number,
  assignments: SeriesVolumeAssignment[],
  db?: DatabaseSync
): number {
  const conn = db ?? getDb();
  const seriesExists = conn
    .prepare("SELECT id FROM series WHERE id = ?")
    .get(seriesId) as { id: number } | undefined;
  if (!seriesExists) {
    throw new Error("丛书不存在");
  }

  const deduplicated: SeriesVolumeAssignment[] = [];
  const seenBookIds = new Set<number>();
  for (const item of assignments) {
    if (!Number.isInteger(item.bookId) || item.bookId <= 0) {
      throw new Error("无效的书籍 ID");
    }
    if (!Number.isInteger(item.seriesOrder) || item.seriesOrder < 1) {
      throw new Error("卷序必须为大于等于 1 的整数");
    }
    if (seenBookIds.has(item.bookId)) continue;
    seenBookIds.add(item.bookId);
    deduplicated.push(item);
  }

  if (deduplicated.length === 0) {
    return 0;
  }

  const updatedAt = nowIso();
  let updatedCount = 0;

  withTransaction(conn, () => {
    const checkBookStmt = conn.prepare("SELECT id FROM books WHERE id = ?");
    const updateStmt = conn.prepare(
      "UPDATE books SET series_id = ?, series_order = ?, updated_at = ? WHERE id = ?"
    );
    for (const item of deduplicated) {
      const bookExists = checkBookStmt.get(item.bookId) as
        | { id: number }
        | undefined;
      if (!bookExists) {
        throw new Error(`书籍不存在（ID: ${item.bookId}）`);
      }
      const res = updateStmt.run(seriesId, item.seriesOrder, updatedAt, item.bookId);
      updatedCount += Number(res.changes);
    }
  });

  return updatedCount;
}
