"use client";

import React, { useState } from "react";
import { BookOpen, KeyRound, Shield, Sparkles, User } from "lucide-react";

interface LoginFormProps {
  nextPath: string;
}

const DEMO_ACCOUNTS = [
  {
    label: "管理员 (admin)",
    roleDesc: "全量权限与后台管理",
    username: "admin",
    password: "admin123",
    icon: Shield,
  },
  {
    label: "读者一 (reader1)",
    roleDesc: "公开 + 读者一专属书籍",
    username: "reader1",
    password: "reader123",
    icon: User,
  },
  {
    label: "读者二 (reader2)",
    roleDesc: "公开 + 读者二专属书籍",
    username: "reader2",
    password: "reader123",
    icon: BookOpen,
  },
];

export function LoginForm({ nextPath }: LoginFormProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showDemo, setShowDemo] = useState(true);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        user?: { role?: string };
      };

      if (!res.ok) {
        setError(data.error || "登录失败，请检查用户名与密码");
        return;
      }

      window.location.href = nextPath || "/";
    } catch {
      setError("网络请求失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-slate-200/90 bg-white p-7 shadow-lg shadow-slate-900/5 sm:p-8">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-amber-200 shadow-sm">
          <BookOpen className="h-6 w-6" />
        </div>
        <h1 className="font-serif text-2xl font-bold tracking-wide text-slate-900">
          墨卷书阁
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          登录您的账号以进入专属授权书库与沉浸式阅读空间
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="login-username"
            className="mb-1.5 block text-sm font-medium text-slate-700"
          >
            用户名
          </label>
          <input
            id="login-username"
            name="username"
            type="text"
            autoComplete="username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="请输入用户名"
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>

        <div>
          <label
            htmlFor="login-password"
            className="mb-1.5 block text-sm font-medium text-slate-700"
          >
            密码
          </label>
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入密码"
            className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <KeyRound className="h-4 w-4" />
          <span>{submitting ? "登录中..." : "登录"}</span>
        </button>
      </form>

      <div className="mt-6 border-t border-slate-100 pt-5">
        <button
          type="button"
          onClick={() => setShowDemo((prev) => !prev)}
          className="flex w-full items-center justify-between text-xs font-medium text-slate-500 hover:text-slate-800"
        >
          <span className="inline-flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-amber-500" />
            演示账号快捷填充
          </span>
          <span>{showDemo ? "收起" : "展开"}</span>
        </button>

        {showDemo && (
          <div className="mt-3 grid grid-cols-1 gap-2">
            {DEMO_ACCOUNTS.map((acc) => {
              const Icon = acc.icon;
              const selected = username === acc.username && password === acc.password;
              return (
                <button
                  key={acc.username}
                  type="button"
                  onClick={() => {
                    setUsername(acc.username);
                    setPassword(acc.password);
                    setError(null);
                  }}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                    selected
                      ? "border-indigo-300 bg-indigo-50/80 text-indigo-900"
                      : "border-slate-200 bg-slate-50/70 text-slate-700 hover:border-slate-300 hover:bg-slate-100/80"
                  }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <Icon className="h-3.5 w-3.5 text-slate-500" />
                    <span>{acc.label}</span>
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {acc.roleDesc}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
