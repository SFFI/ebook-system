import React from "react";
import Link from "next/link";
import { getPageUser } from "@/lib/session";
import { RegisterForm } from "@/components/RegisterForm";

interface RegisterPageProps {
  searchParams: Promise<{ next?: string }>;
}

function sanitizeNextPath(raw: string | undefined): string {
  if (!raw) return "/";
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    return raw;
  }
  return "/";
}

export default async function RegisterPage({
  searchParams,
}: RegisterPageProps) {
  const params = await searchParams;
  const nextPath = sanitizeNextPath(params.next);
  const currentUser = await getPageUser();

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-100 via-stone-50 to-indigo-50/40 px-4 py-12">
      <RegisterForm nextPath={nextPath} />
      {currentUser && (
        <p className="mt-5 text-xs text-slate-500">
          当前已登录为{" "}
          <span className="font-medium text-slate-700">
            {currentUser.display_name}
          </span>
          ，可直接{" "}
          <Link
            href="/"
            className="font-medium text-indigo-600 hover:underline"
          >
            进入首页
          </Link>
        </p>
      )}
    </main>
  );
}
