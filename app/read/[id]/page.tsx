import React from "react";
import Link from "next/link";
import { ArrowLeft, Lock, SearchX } from "lucide-react";
import { getBookReaderPayload } from "@/lib/books";
import { requirePageUser } from "@/lib/session";
import { EbookReaderClient } from "@/components/reader/EbookReaderClient";

interface ReaderPageProps {
  params: Promise<{ id: string }>;
}

export default async function ReaderPage({ params }: ReaderPageProps) {
  const { id: rawId } = await params;
  const user = await requirePageUser(`/read/${rawId}`);

  const bookId = /^\d+$/.test(rawId) ? Number(rawId) : null;

  let payload:
    | Awaited<ReturnType<typeof getBookReaderPayload>>
    | { status: "error"; message: string };

  try {
    payload =
      bookId !== null
        ? await getBookReaderPayload(user, bookId)
        : { status: "not_found" };
  } catch (err) {
    payload = {
      status: "error",
      message:
        err instanceof Error ? err.message : "加载电子书内容时发生异常",
    };
  }

  if (payload.status === "forbidden") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <Lock className="h-7 w-7" />
          </div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            暂无权限阅读此书
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            当前账号（{user.display_name}）未被授权阅读该电子书，系统已拦截全部正文与文件访问。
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
    );
  }

  if (payload.status === "not_found") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <SearchX className="h-7 w-7" />
          </div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            书籍不存在
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            您尝试打开的电子书不存在或已被移除。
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
    );
  }

  if (payload.status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            无法加载电子书内容
          </h1>
          <p className="mt-2 text-sm text-rose-600">{payload.message}</p>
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
    );
  }

  return (
    <EbookReaderClient
      book={payload.book}
      content={payload.content}
      fileUrl={payload.fileUrl}
      initialProgress={payload.progress}
      initialNotes={payload.notes}
    />
  );
}
