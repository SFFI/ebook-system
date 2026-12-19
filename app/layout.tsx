import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "墨卷书阁 · 电子书阅读与管理系统",
  description: "面向团队与书友的电子书阅读、书架管理与精细授权书库系统",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="min-h-screen bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
