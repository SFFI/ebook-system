import React from "react";
import { Navbar } from "@/components/Navbar";
import { BooksCatalogClient } from "@/components/client/BooksCatalogClient";
import { toPublicUser } from "@/lib/auth";
import { listBooksForUser } from "@/lib/books";
import { CATALOG_PAGE_SIZE } from "@/lib/pagination";
import { listCategoriesForUser } from "@/lib/categories";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { listSeriesForUser } from "@/lib/series";
import { getPageUser } from "@/lib/session";
import type { BookFormat } from "@/lib/types";
import { BOOK_FORMATS } from "@/lib/types";

interface BooksPageProps {
  searchParams: Promise<{
    q?: string;
    categoryId?: string;
    seriesId?: string;
    tag?: string;
    format?: string;
    minRating?: string;
  }>;
}

export default async function BooksPage({ searchParams }: BooksPageProps) {
  const params = await searchParams;
  const user = await getPageUser();
  const isAuthenticated = user !== null;
  const publicUser = user ? toPublicUser(user) : null;
  const actor = user ?? PUBLIC_READER_ACTOR;

  const initialQuery = params.q?.trim() || "";
  const initialCategoryId =
    params.categoryId && /^\d+$/.test(params.categoryId)
      ? Number(params.categoryId)
      : null;
  const initialSeriesId =
    params.seriesId && /^\d+$/.test(params.seriesId)
      ? Number(params.seriesId)
      : null;
  const initialTag = params.tag?.trim() || "";
  const initialFormat: BookFormat | null =
    params.format && BOOK_FORMATS.includes(params.format as BookFormat)
      ? (params.format as BookFormat)
      : null;
  const initialMinRating =
    params.minRating && Number.isFinite(Number(params.minRating))
      ? Number(params.minRating)
      : null;

  const initialResult = listBooksForUser(actor, {
    q: initialQuery || undefined,
    categoryId: initialCategoryId ?? undefined,
    seriesId: initialSeriesId ?? undefined,
    tag: initialTag || undefined,
    format: initialFormat ?? undefined,
    minRating: initialMinRating ?? undefined,
    sort: "recent",
    page: 1,
    pageSize: CATALOG_PAGE_SIZE,
  });

  const { tree: categoryTree } = listCategoriesForUser(actor);
  const seriesList = listSeriesForUser(actor);

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <BooksCatalogClient
          initialBooks={initialResult.books}
          initialTotal={initialResult.total}
          initialAllTags={initialResult.allTags}
          categoryTree={categoryTree}
          seriesList={seriesList}
          isAuthenticated={isAuthenticated}
          initialFilters={{
            q: initialQuery,
            categoryId: initialCategoryId,
            seriesId: initialSeriesId,
            tag: initialTag,
            format: initialFormat,
            minRating: initialMinRating,
          }}
        />
      </main>
    </div>
  );
}
