import React from "react";
import Link from "next/link";
import { ArrowLeft, Lock, SearchX } from "lucide-react";
import { Navbar } from "@/components/Navbar";
import { BookDetailClient } from "@/components/client/BookDetailClient";
import { toPublicUser } from "@/lib/auth";
import { getBookDetailForUser } from "@/lib/books";
import { requirePageUser } from "@/lib/session";

interface BookDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function BookDetailPage({ params }: BookDetailPageProps) {
  const { id: rawId } = await params;
  const user = await requirePageUser(`/books/${rawId}`);
  const publicUser = toPublicUser(user);

  const bookId = /^\d+$/.test(rawId) ? Number(rawId) : null;
  const detail =
    bookId !== null ? getBookDetailForUser(user, bookId) : { status: "not_found" as const };

  if (detail.status === "forbidden") {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={publicUser} />
        <main className="mx-auto max-w-2xl px-4 py-16">
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600">
              <Lock className="h-7 w-7" />
            </div>
            <h1 className="font-serif text-2xl font-bold text-slate-900">
              暂无权限查看此书
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              当前账号（{publicUser.displayName}）尚未获得访问该电子书的授权。如需阅读，请联系管理员为您开放权限。
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link
                href="/books"
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>返回书库</span>
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  if (detail.status === "not_found") {
    return (
      <div className="min-h-screen bg-slate-50">
        <Navbar user={publicUser} />
        <main className="mx-auto max-w-2xl px-4 py-16">
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
              <SearchX className="h-7 w-7" />
            </div>
            <h1 className="font-serif text-2xl font-bold text-slate-900">
              书籍不存在
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              您访问的书籍可能已被下架或链接有误。
            </p>
            <div className="mt-6 flex justify-center">
              <Link
                href="/books"
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <ArrowLeft className="h-4 w-4" />
                <span>返回书库</span>
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar user={publicUser} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8">
        <BookDetailClient
          initialBook={detail.book}
          seriesVolumes={detail.seriesVolumes}
          notes={detail.notes}
          isAdmin={publicUser.role === "ADMIN"}
        />
      </main>
    </div>
  );
}
