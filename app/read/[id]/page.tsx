import React from "react";
import Link from "next/link";
import { ArrowLeft, Lock, LogIn, SearchX, UserPlus } from "lucide-react";
import {
  claimBookShareForUser,
  getBookReaderPayloadByPublicId,
} from "@/lib/books";
import { PUBLIC_READER_ACTOR } from "@/lib/permissions";
import { getPageUser } from "@/lib/session";
import { EbookReaderClient } from "@/components/reader/EbookReaderClient";

interface ReaderPageProps {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ ch?: string; share?: string }>;
}

export default async function ReaderPage({
  params,
  searchParams,
}: ReaderPageProps) {
  const { id: rawId } = await params;
  const sp = searchParams ? await searchParams : undefined;
  const user = await getPageUser();
  const isAuthenticated = user !== null;
  const actor = user ?? PUBLIC_READER_ACTOR;

  const parsedCh =
    sp?.ch && /^\d+$/.test(sp.ch) ? Number(sp.ch) : undefined;
  const shareToken = sp?.share?.trim() || "";
  const readerReturnPath = `/read/${rawId}${shareToken ? `?share=${encodeURIComponent(shareToken)}` : ""}`;

  let payload:
    | Awaited<ReturnType<typeof getBookReaderPayloadByPublicId>>
    | { status: "error"; message: string };

  try {
    payload = await getBookReaderPayloadByPublicId(actor, rawId, undefined, {
      chapterIndex: parsedCh,
    });

    // Auto-claim shared private book visibility once recipient is logged in
    if (payload.status === "forbidden" && isAuthenticated && shareToken) {
      const claim = claimBookShareForUser(user, rawId, shareToken);
      if (claim.status === "ok") {
        payload = await getBookReaderPayloadByPublicId(user, rawId, undefined, {
          chapterIndex: parsedCh,
        });
      }
    }
  } catch (err) {
    payload = {
      status: "error",
      message:
        err instanceof Error ? err.message : "加载电子书内容时发生异常",
    };
  }

  if (payload.status === "forbidden") {
    if (!isAuthenticated) {
      if (shareToken) {
        return (
          <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
                <Lock className="h-7 w-7" />
              </div>
              <h1 className="font-serif text-2xl font-bold text-slate-900">
                登录后自动开启分享书籍
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                您正在访问他人分享的专属电子书，请登录或注册账号，登录成功后将自动为您新增可见权限并开始阅读。
              </p>
              <div className="mt-6 flex flex-wrap justify-center gap-3">
                <Link
                  href={`/login?next=${encodeURIComponent(readerReturnPath)}`}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
                >
                  <LogIn className="h-4 w-4" />
                  <span>登录并开启阅读</span>
                </Link>
                <Link
                  href={`/register?next=${encodeURIComponent(readerReturnPath)}`}
                  className="inline-flex items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-5 py-2.5 text-sm font-medium text-indigo-700 hover:bg-indigo-100"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>注册新账号</span>
                </Link>
              </div>
            </div>
          </main>
        );
      }

      return (
        <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
              <Lock className="h-7 w-7" />
            </div>
            <h1 className="font-serif text-2xl font-bold text-slate-900">
              请先登录后阅读此书
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              该电子书为非公开馆藏，请登录具备权限的账号后阅读。
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link
                href={`/login?next=${encodeURIComponent(readerReturnPath)}`}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <LogIn className="h-4 w-4" />
                <span>前往登录</span>
              </Link>
              <Link
                href="/books"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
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
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rose-50 text-rose-600">
            <Lock className="h-7 w-7" />
          </div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            暂无权限阅读此书
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">
            当前账号（{user?.display_name}）未被授权阅读该电子书，系统已拦截全部正文与文件访问。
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
      isAuthenticated={isAuthenticated}
      initialProgress={payload.progress}
      initialNotes={payload.notes}
    />
  );
}
