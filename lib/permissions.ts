import type { DatabaseSync } from "node:sqlite";
import { getDb, nowIso, withTransaction } from "./db";
import type { BookRecord, UserRecord } from "./types";

export const PUBLIC_READER_ACTOR: Pick<UserRecord, "id" | "role" | "status"> = {
  id: 0,
  role: "USER",
  status: "ACTIVE",
};

export function canUserAccessBook(
  user: Pick<UserRecord, "id" | "role" | "status">,
  book: Pick<BookRecord, "id" | "visibility">,
  db?: DatabaseSync
): boolean {
  if (user.status !== "ACTIVE") {
    return false;
  }
  if (book.visibility === "PUBLIC") {
    return true;
  }
  if (user.role === "ADMIN") {
    return true;
  }
  if (user.id <= 0) {
    return false;
  }
  if (book.visibility === "PRIVATE") {
    return false;
  }
  if (book.visibility === "RESTRICTED") {
    const conn = db ?? getDb();
    const row = conn
      .prepare(
        "SELECT 1 AS ok FROM book_user_access WHERE book_id = ? AND user_id = ? LIMIT 1"
      )
      .get(book.id, user.id) as { ok: number } | undefined;
    return Boolean(row);
  }
  return false;
}

export function canUserAccessBookById(
  user: Pick<UserRecord, "id" | "role" | "status">,
  bookId: number,
  db?: DatabaseSync
): { allowed: boolean; exists: boolean; book: BookRecord | null } {
  const conn = db ?? getDb();
  const book = conn
    .prepare("SELECT * FROM books WHERE id = ?")
    .get(bookId) as BookRecord | undefined;

  if (!book) {
    return { allowed: false, exists: false, book: null };
  }

  return {
    allowed: canUserAccessBook(user, book, conn),
    exists: true,
    book,
  };
}

export function getAccessibleBookIdsForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  db?: DatabaseSync
): number[] | null {
  if (user.status !== "ACTIVE") {
    return [];
  }
  if (user.role === "ADMIN") {
    return null;
  }
  const conn = db ?? getDb();
  if (user.id <= 0) {
    const rows = conn
      .prepare(
        `SELECT id FROM books
         WHERE visibility = 'PUBLIC'
         ORDER BY id ASC`
      )
      .all() as { id: number }[];
    return rows.map((r) => r.id);
  }
  const rows = conn
    .prepare(
      `SELECT DISTINCT b.id
       FROM books b
       LEFT JOIN book_user_access a
         ON a.book_id = b.id AND a.user_id = ?
       WHERE b.visibility = 'PUBLIC'
          OR (b.visibility = 'RESTRICTED' AND a.user_id IS NOT NULL)
       ORDER BY b.id ASC`
    )
    .all(user.id) as { id: number }[];

  return rows.map((r) => r.id);
}

export function listAllowedUserIdsForBook(
  bookId: number,
  db?: DatabaseSync
): number[] {
  const conn = db ?? getDb();
  const rows = conn
    .prepare(
      "SELECT user_id FROM book_user_access WHERE book_id = ? ORDER BY user_id ASC"
    )
    .all(bookId) as { user_id: number }[];

  return rows.map((r) => r.user_id);
}

export function setBookAllowedUsers(
  bookId: number,
  userIds: number[],
  db?: DatabaseSync
): number[] {
  const conn = db ?? getDb();
  const uniqueIds = Array.from(
    new Set(userIds.filter((id) => Number.isInteger(id) && id > 0))
  );

  return withTransaction(conn, () => {
    const bookExists = conn
      .prepare("SELECT id FROM books WHERE id = ?")
      .get(bookId) as { id: number } | undefined;

    conn
      .prepare("DELETE FROM book_user_access WHERE book_id = ?")
      .run(bookId);

    if (!bookExists || uniqueIds.length === 0) {
      return [];
    }

    const validUserIdSet = new Set<number>();
    for (let i = 0; i < uniqueIds.length; i += 500) {
      const chunk = uniqueIds.slice(i, i + 500);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = conn
        .prepare(`SELECT id FROM users WHERE id IN (${placeholders})`)
        .all(...chunk) as { id: number }[];
      for (const row of rows) {
        validUserIdSet.add(row.id);
      }
    }

    const validIds = uniqueIds.filter((id) => validUserIdSet.has(id));
    if (validIds.length === 0) {
      return [];
    }

    const grantedAt = nowIso();
    const insertStmt = conn.prepare(
      "INSERT INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
    );
    for (const uid of validIds) {
      insertStmt.run(bookId, uid, grantedAt);
    }

    return validIds;
  });
}

export function setUserBookAccessBatch(
  userId: number,
  grantBookIds: number[],
  revokeBookIds: number[],
  db?: DatabaseSync
): { granted: number; revoked: number } {
  const conn = db ?? getDb();
  const cleanRevokeIds = Array.from(
    new Set(revokeBookIds.filter((id) => Number.isInteger(id) && id > 0))
  );
  const revokeSet = new Set(cleanRevokeIds);
  const cleanGrantIds = Array.from(
    new Set(
      grantBookIds.filter(
        (id) => Number.isInteger(id) && id > 0 && !revokeSet.has(id)
      )
    )
  );

  return withTransaction(conn, () => {
    const userExists = conn
      .prepare("SELECT id FROM users WHERE id = ?")
      .get(userId) as { id: number } | undefined;
    if (!userExists) {
      return { granted: 0, revoked: 0 };
    }

    let revoked = 0;
    for (let i = 0; i < cleanRevokeIds.length; i += 500) {
      const chunk = cleanRevokeIds.slice(i, i + 500);
      const placeholders = chunk.map(() => "?").join(", ");
      const result = conn
        .prepare(
          `DELETE FROM book_user_access
           WHERE user_id = ? AND book_id IN (${placeholders})`
        )
        .run(userId, ...chunk);
      revoked += Number(result.changes);
    }

    if (cleanGrantIds.length === 0) {
      return { granted: 0, revoked };
    }

    const validBookIds: number[] = [];
    for (let i = 0; i < cleanGrantIds.length; i += 500) {
      const chunk = cleanGrantIds.slice(i, i + 500);
      const placeholders = chunk.map(() => "?").join(", ");
      const rows = conn
        .prepare(
          `SELECT id FROM books
           WHERE id IN (${placeholders}) AND visibility = 'RESTRICTED'`
        )
        .all(...chunk) as { id: number }[];
      for (const row of rows) {
        validBookIds.push(row.id);
      }
    }

    let granted = 0;
    if (validBookIds.length > 0) {
      const grantedAt = nowIso();
      const insertStmt = conn.prepare(
        "INSERT OR IGNORE INTO book_user_access (book_id, user_id, granted_at) VALUES (?, ?, ?)"
      );
      for (const bookId of validBookIds) {
        const result = insertStmt.run(bookId, userId, grantedAt);
        granted += Number(result.changes);
      }
    }

    return { granted, revoked };
  });
}
