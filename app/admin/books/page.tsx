import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUserFromRequest, toPublicUser } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { listCategoriesForUser } from "@/lib/categories";
import { getDb } from "@/lib/db";
import { getServerScanDirectory } from "@/lib/settings";
import { listSeriesForUser } from "@/lib/series";
import type { UserRecord } from "@/lib/types";
import { BooksManagerClient } from "@/components/admin/BooksManagerClient";

export const dynamic = "force-dynamic";

interface AdminBooksPageProps {
  searchParams: Promise<{
    q?: string;
    format?: string;
    visibility?: string;
    review?: string;
    categoryId?: string;
    seriesId?: string;
    create?: string;
  }>;
}

export default async function AdminBooksPage({
  searchParams,
}: AdminBooksPageProps) {
  const user = await getCurrentUserFromRequest();
  if (!user) {
    redirect("/login?next=/admin");
  }
  if (user.role !== "ADMIN") {
    redirect("/");
  }

  const sp = await searchParams;
  const db = getDb();

  const { books, allTags } = listBooksForUser(user, {}, db);
  const { tree: categoryTree } = listCategoriesForUser(user, db);
  const seriesList = listSeriesForUser(user, db);

  const userRows = db
    .prepare("SELECT * FROM users ORDER BY id ASC")
    .all() as unknown as UserRecord[];
  const users = userRows.map(toPublicUser);

  const accessRows = db
    .prepare(
      "SELECT book_id, user_id FROM book_user_access ORDER BY book_id ASC, user_id ASC"
    )
    .all() as { book_id: number; user_id: number }[];

  const bookAccessMap: Record<number, number[]> = {};
  for (const row of accessRows) {
    if (!bookAccessMap[row.book_id]) {
      bookAccessMap[row.book_id] = [];
    }
    bookAccessMap[row.book_id].push(row.user_id);
  }

  const initialCategoryId =
    sp.categoryId && /^\d+$/.test(sp.categoryId)
      ? Number(sp.categoryId)
      : null;

  return (
    <BooksManagerClient
      initialBooks={books}
      initialAllTags={allTags}
      categories={categoryTree}
      seriesList={seriesList}
      users={users}
      initialBookAccessMap={bookAccessMap}
      defaultScanDirectory={getServerScanDirectory(db)}
      initialFilters={{
        q: sp.q ?? "",
        format: sp.format ?? "",
        visibility: sp.visibility ?? "",
        review: sp.review ?? "",
        categoryId: initialCategoryId,
        openCreateModal: sp.create === "1",
      }}
    />
  );
}
