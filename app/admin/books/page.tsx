import React from "react";
import { redirect } from "next/navigation";
import { getCurrentUserFromRequest, toPublicUser } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { ADMIN_BOOKS_PAGE_SIZE } from "@/lib/pagination";
import { listCategoriesForUser } from "@/lib/categories";
import { getDb } from "@/lib/db";
import { getServerScanDirectory } from "@/lib/settings";
import { listSeriesForUser } from "@/lib/series";
import {
  BOOK_FORMATS,
  PUBLISH_REQUEST_STATUSES,
  BOOK_VISIBILITIES,
  type BookFormat,
  type BookVisibility,
  type PublishRequestStatus,
  type UserRecord,
} from "@/lib/types";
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

  const initialCategoryId =
    sp.categoryId && /^\d+$/.test(sp.categoryId)
      ? Number(sp.categoryId)
      : null;
  const initialQ = sp.q?.trim() || undefined;
  const initialFormat =
    sp.format && BOOK_FORMATS.includes(sp.format as BookFormat)
      ? (sp.format as BookFormat)
      : undefined;
  const initialVisibility =
    sp.visibility && BOOK_VISIBILITIES.includes(sp.visibility as BookVisibility)
      ? (sp.visibility as BookVisibility)
      : undefined;
  const initialReview =
    sp.review &&
    PUBLISH_REQUEST_STATUSES.includes(sp.review as PublishRequestStatus)
      ? (sp.review as PublishRequestStatus)
      : undefined;

  const initialResult = listBooksForUser(
    user,
    {
      q: initialQ,
      format: initialFormat,
      visibility: initialVisibility,
      publishRequestStatus: initialReview,
      categoryId: initialCategoryId ?? undefined,
      sort: "recent",
      page: 1,
      pageSize: ADMIN_BOOKS_PAGE_SIZE,
    },
    db
  );
  const initialPendingCount = listBooksForUser(
    user,
    { publishRequestStatus: "PENDING", sort: "recent", pageSize: 1 },
    db
  ).total;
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

  return (
    <BooksManagerClient
      initialBooks={initialResult.books}
      initialTotal={initialResult.total}
      initialAccessibleTotal={initialResult.accessibleTotal}
      initialPendingCount={initialPendingCount}
      initialAllTags={initialResult.allTags}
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
