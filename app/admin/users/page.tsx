import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUserFromRequest, toPublicUser } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { listCategoriesForUser } from "@/lib/categories";
import { getDb } from "@/lib/db";
import { listSeriesForUser } from "@/lib/series";
import type { UserRecord } from "@/lib/types";
import { UsersManagerClient } from "@/components/admin/UsersManagerClient";

export const dynamic = "force-dynamic";

interface AdminUserRow extends UserRecord {
  granted_restricted_count: number;
  shelf_count: number;
}

export default async function AdminUsersPage() {
  const user = await getCurrentUserFromRequest();
  if (!user) {
    redirect("/login?next=/admin");
  }
  if (user.role !== "ADMIN") {
    redirect("/");
  }

  const db = getDb();

  const rows = db
    .prepare(
      `SELECT
        u.id,
        u.username,
        u.display_name,
        u.email,
        u.password_hash,
        u.role,
        u.status,
        u.created_at,
        u.updated_at,
        (
          SELECT COUNT(*)
          FROM book_user_access a
          INNER JOIN books b ON b.id = a.book_id
          WHERE a.user_id = u.id AND b.visibility = 'RESTRICTED'
        ) AS granted_restricted_count,
        (
          SELECT COUNT(*)
          FROM shelf_items s
          WHERE s.user_id = u.id
        ) AS shelf_count
      FROM users u
      ORDER BY u.id ASC`
    )
    .all() as unknown as AdminUserRow[];

  const initialUsers = rows.map((row) => ({
    ...toPublicUser(row),
    grantedRestrictedCount: Number(row.granted_restricted_count ?? 0),
    shelfCount: Number(row.shelf_count ?? 0),
  }));

  const { books: initialBooks } = listBooksForUser(user, {}, db);
  const { tree: initialCategories } = listCategoriesForUser(user, db);
  const initialSeries = listSeriesForUser(user, db);

  const accessRows = db
    .prepare(
      "SELECT user_id, book_id FROM book_user_access ORDER BY user_id ASC, book_id ASC"
    )
    .all() as { user_id: number; book_id: number }[];

  const initialUserAccessMap: Record<number, number[]> = {};
  for (const row of accessRows) {
    if (!initialUserAccessMap[row.user_id]) {
      initialUserAccessMap[row.user_id] = [];
    }
    initialUserAccessMap[row.user_id].push(row.book_id);
  }

  return (
    <UsersManagerClient
      currentUserId={user.id}
      initialUsers={initialUsers}
      initialBooks={initialBooks}
      initialCategories={initialCategories}
      initialSeries={initialSeries}
      initialUserAccessMap={initialUserAccessMap}
    />
  );
}
