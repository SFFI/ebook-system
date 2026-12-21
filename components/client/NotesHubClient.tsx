"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  BookMarked,
  BookOpen,
  Edit3,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  NOTE_COLOR_STYLES,
  NOTE_TYPE_LABELS,
} from "@/lib/format";
import { NOTE_COLORS, NOTE_TYPES } from "@/lib/types";
import type { NoteColor, NoteType, ReadingNoteItem } from "@/lib/types";

interface NotesHubClientProps {
  initialNotes: ReadingNoteItem[];
}

type TypeFilter = "ALL" | NoteType;

function buildJumpHref(note: ReadingNoteItem): string {
  const params = new URLSearchParams();
  if (typeof note.location.chapterIndex === "number") {
    params.set("ch", String(note.location.chapterIndex));
  }
  if (typeof note.location.pageNumber === "number") {
    params.set("page", String(note.location.pageNumber));
  }
  const qs = params.toString();
  const key = note.bookPublicId || String(note.bookId);
  return qs ? `/read/${key}?${qs}` : `/read/${key}`;
}

function formatLocation(note: ReadingNoteItem): string {
  if (typeof note.location.pageNumber === "number") {
    return `第 ${note.location.pageNumber} 页`;
  }
  if (note.location.lastChapterTitle) {
    return note.location.lastChapterTitle;
  }
  if (typeof note.location.chapterIndex === "number") {
    return `第 ${note.location.chapterIndex + 1} 章`;
  }
  return "全书标注";
}

export function NotesHubClient({ initialNotes }: NotesHubClientProps) {
  const [notes, setNotes] = useState<ReadingNoteItem[]>(initialNotes);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("ALL");
  const [bookFilter, setBookFilter] = useState<string>("ALL");
  const [keyword, setKeyword] = useState("");

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editType, setEditType] = useState<NoteType>("NOTE");
  const [editColor, setEditColor] = useState<NoteColor>("YELLOW");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const distinctBooks = useMemo(() => {
    const map = new Map<number, string>();
    for (const n of notes) {
      if (!map.has(n.bookId)) {
        map.set(n.bookId, n.bookTitle || `书籍 #${n.bookId}`);
      }
    }
    return Array.from(map.entries()).map(([id, title]) => ({ id, title }));
  }, [notes]);

  const counts = useMemo(
    () => ({
      ALL: notes.length,
      BOOKMARK: notes.filter((n) => n.type === "BOOKMARK").length,
      HIGHLIGHT: notes.filter((n) => n.type === "HIGHLIGHT").length,
      NOTE: notes.filter((n) => n.type === "NOTE").length,
    }),
    [notes]
  );

  const filteredNotes = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return notes.filter((n) => {
      if (typeFilter !== "ALL" && n.type !== typeFilter) return false;
      if (bookFilter !== "ALL" && String(n.bookId) !== bookFilter) return false;
      if (q) {
        const haystack = [
          n.content,
          n.selectedText ?? "",
          n.bookTitle ?? "",
          n.bookAuthor ?? "",
          n.location.lastChapterTitle ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [notes, typeFilter, bookFilter, keyword]);

  function startEdit(note: ReadingNoteItem) {
    setError(null);
    setEditingId(note.id);
    setEditContent(note.content);
    setEditType(note.type);
    setEditColor(note.color);
  }

  async function handleSaveEdit(noteId: number) {
    if (!editContent.trim()) {
      setError("笔记内容不能为空");
      return;
    }
    setBusyId(noteId);
    setError(null);
    try {
      const res = await fetch(`/api/notes/${noteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: editContent.trim(),
          type: editType,
          color: editColor,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || "更新笔记失败");
        return;
      }
      const data = (await res.json()) as { note: ReadingNoteItem };
      setNotes((prev) => prev.map((n) => (n.id === noteId ? data.note : n)));
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(noteId: number) {
    setBusyId(noteId);
    setError(null);
    try {
      const res = await fetch(`/api/notes/${noteId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setNotes((prev) => prev.filter((n) => n.id !== noteId));
        if (editingId === noteId) setEditingId(null);
      }
    } finally {
      setBusyId(null);
    }
  }

  const tabs: Array<{ key: TypeFilter; label: string }> = [
    { key: "ALL", label: "全部" },
    { key: "BOOKMARK", label: "书签" },
    { key: "HIGHLIGHT", label: "划线" },
    { key: "NOTE", label: "笔记" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-bold text-slate-900">
            我的笔记与书签
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            集中回顾全书书签、摘录划线与读书心得，一键跳回原书章节或页码
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700"
        >
          {error}
        </div>
      )}

      {/* Filter Bar */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {tabs.map((tab) => {
              const active = typeFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setTypeFilter(tab.key)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
                    active
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] ${
                      active
                        ? "bg-white/20 text-white"
                        : "bg-white text-slate-500"
                    }`}
                  >
                    {counts[tab.key]}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <select
              aria-label="按书籍筛选笔记"
              value={bookFilter}
              onChange={(e) => setBookFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="ALL">全部书籍</option>
              {distinctBooks.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.title}
                </option>
              ))}
            </select>

            <div className="relative sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索笔记、摘录或书名..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Notes List */}
      {filteredNotes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <BookMarked className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 font-serif text-lg font-bold text-slate-800">
            暂无符合条件的笔记
          </p>
          <p className="mt-1 text-sm text-slate-500">
            进入阅读页面即可随时添加书签、划线摘录与批注。
          </p>
          <Link
            href="/books"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-700"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>前往书库</span>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredNotes.map((note) => {
            const colorStyle = NOTE_COLOR_STYLES[note.color];
            const isEditing = editingId === note.id;
            const isBusy = busyId === note.id;

            return (
              <article
                key={note.id}
                className={`flex flex-col rounded-2xl border p-5 shadow-sm transition-shadow hover:shadow-md ${colorStyle.bg} ${colorStyle.border}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${colorStyle.dot}`}
                      />
                      <span className="rounded bg-white/85 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {NOTE_TYPE_LABELS[note.type]}
                      </span>
                      <span className="truncate text-xs text-slate-500">
                        {formatLocation(note)}
                      </span>
                    </div>

                    <Link
                      href={`/books/${note.bookPublicId || note.bookId}`}
                      className="mt-1.5 block truncate font-serif text-base font-bold text-slate-900 hover:text-indigo-700"
                    >
                      {note.bookTitle || `书籍 #${note.bookId}`}
                    </Link>
                    {note.bookAuthor && (
                      <p className="text-xs text-slate-500">{note.bookAuthor}</p>
                    )}
                  </div>

                  <Link
                    href={buildJumpHref(note)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>跳转阅读</span>
                  </Link>
                </div>

                {note.selectedText && !isEditing && (
                  <blockquote className="mt-3 rounded-lg border-l-2 border-slate-400/70 bg-white/60 px-3 py-2 text-xs italic leading-relaxed text-slate-600">
                    “{note.selectedText}”
                  </blockquote>
                )}

                {isEditing ? (
                  <div className="mt-3 space-y-2.5 rounded-xl bg-white/85 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {NOTE_TYPES.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setEditType(t)}
                            className={`rounded-md px-2 py-1 text-xs font-medium ${
                              editType === t
                                ? "bg-slate-900 text-white"
                                : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {NOTE_TYPE_LABELS[t]}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {NOTE_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            aria-label={`选择颜色 ${c}`}
                            onClick={() => setEditColor(c)}
                            className={`h-5 w-5 rounded-full ${
                              NOTE_COLOR_STYLES[c].dot
                            } ${
                              editColor === c
                                ? "ring-2 ring-slate-800 ring-offset-1"
                                : ""
                            }`}
                          />
                        ))}
                      </div>
                    </div>

                    <textarea
                      rows={3}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
                    />

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveEdit(note.id)}
                        className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                      >
                        {isBusy ? "保存中..." : "保存修改"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-800">
                      {note.content}
                    </p>

                    <div className="mt-auto flex items-center justify-between border-t border-black/5 pt-3 text-xs text-slate-500">
                      <span>更新于 {note.updatedAt.slice(0, 10)}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => startEdit(note)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-white/70"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          <span>编辑</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDelete(note.id)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50/80 disabled:opacity-60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>删除</span>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
