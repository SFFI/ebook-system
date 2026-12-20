"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FileText,
  List,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { PdfCanvasReader } from "@/components/reader/PdfCanvasReader";
import { NOTE_COLOR_STYLES, NOTE_TYPE_LABELS } from "@/lib/format";
import { NOTE_COLORS, NOTE_TYPES } from "@/lib/types";
import type {
  BookItem,
  NoteColor,
  NoteType,
  ParsedEbookContent,
  ReadingLocation,
  ReadingNoteItem,
} from "@/lib/types";

type ReaderTheme = "light" | "sepia" | "dark";
type SaveStatus = "idle" | "saving" | "saved" | "error";

interface ReaderPrefs {
  fontSize: number;
  lineHeight: number;
  theme: ReaderTheme;
}

interface EbookReaderClientProps {
  book: BookItem;
  content: ParsedEbookContent;
  fileUrl: string;
  initialProgress: {
    progressPercent: number;
    location: ReadingLocation;
    lastReadAt: string | null;
  };
  initialNotes: ReadingNoteItem[];
}

const PREFS_STORAGE_KEY = "ebook_reader_prefs";
const MIN_FONT_SIZE = 14;
const MAX_FONT_SIZE = 26;
const LINE_HEIGHT_CYCLE = [1.6, 1.85, 2.1];

const THEME_STYLES: Record<
  ReaderTheme,
  {
    label: string;
    pageBg: string;
    barBg: string;
    border: string;
    text: string;
    muted: string;
    activeBtn: string;
    idleBtn: string;
    proseSurface: string;
  }
> = {
  light: {
    label: "日间",
    pageBg: "bg-slate-50 text-slate-900",
    barBg: "bg-white/95 text-slate-900",
    border: "border-slate-200",
    text: "text-slate-900",
    muted: "text-slate-500",
    activeBtn: "bg-slate-900 text-white",
    idleBtn: "bg-slate-100 text-slate-700 hover:bg-slate-200",
    proseSurface: "bg-white border border-slate-200/80 text-slate-800 shadow-sm",
  },
  sepia: {
    label: "护眼",
    pageBg: "bg-[#efe5cf] text-[#382d1f]",
    barBg: "bg-[#f7efdf]/95 text-[#382d1f]",
    border: "border-[#dfd1b2]",
    text: "text-[#382d1f]",
    muted: "text-[#7d6b54]",
    activeBtn: "bg-[#4b3a24] text-[#f8f1e1]",
    idleBtn: "bg-[#eadcc1] text-[#4b3a24] hover:bg-[#e0cfa9]",
    proseSurface:
      "bg-[#f7efdf] border border-[#dfd1b2] text-[#3a2e20] shadow-sm",
  },
  dark: {
    label: "夜间",
    pageBg: "bg-slate-950 text-slate-100",
    barBg: "bg-slate-900/95 text-slate-100",
    border: "border-slate-800",
    text: "text-slate-100",
    muted: "text-slate-400",
    activeBtn: "bg-amber-300 text-slate-950",
    idleBtn: "bg-slate-800 text-slate-300 hover:bg-slate-700",
    proseSurface:
      "bg-slate-900 border border-slate-800 text-slate-200 shadow-sm",
  },
};

function parseInitialUrlTarget(): { ch: number | null; page: number | null } {
  if (typeof window === "undefined") return { ch: null, page: null };
  const sp = new URLSearchParams(window.location.search);
  const chRaw = sp.get("ch");
  const pageRaw = sp.get("page");
  const ch = chRaw !== null && /^\d+$/.test(chRaw) ? Number(chRaw) : null;
  const page =
    pageRaw !== null && /^\d+$/.test(pageRaw) ? Number(pageRaw) : null;
  return { ch, page };
}

function formatNoteLocationLabel(note: ReadingNoteItem): string {
  if (typeof note.location.pageNumber === "number") {
    return `第 ${note.location.pageNumber} 页`;
  }
  if (note.location.lastChapterTitle) {
    return note.location.lastChapterTitle;
  }
  if (typeof note.location.chapterIndex === "number") {
    return `第 ${note.location.chapterIndex + 1} 章`;
  }
  return "当前位置";
}

export function EbookReaderClient({
  book,
  content,
  fileUrl,
  initialProgress,
  initialNotes,
}: EbookReaderClientProps) {
  const chapters = content.chapters ?? [];
  const totalChapters = Math.max(1, chapters.length);
  const totalPdfPages = Math.max(
    1,
    content.totalPages ?? initialProgress.location.totalPages ?? 1
  );

  // Reader display preferences
  const [fontSize, setFontSize] = useState<number>(18);
  const [lineHeight, setLineHeight] = useState<number>(1.85);
  const [theme, setTheme] = useState<ReaderTheme>("light");

  // Navigation state
  const [currentChapterIndex, setCurrentChapterIndex] = useState<number>(() => {
    const saved = initialProgress.location.chapterIndex;
    if (typeof saved === "number" && saved >= 0 && saved < totalChapters) {
      return saved;
    }
    return 0;
  });
  const [currentPdfPage, setCurrentPdfPage] = useState<number>(() => {
    const saved = initialProgress.location.pageNumber;
    if (typeof saved === "number" && saved >= 1) {
      return Math.min(totalPdfPages, Math.floor(saved));
    }
    return 1;
  });
  const [pdfJumpTarget, setPdfJumpTarget] = useState<{
    page: number;
    nonce: number;
  } | null>(null);
  const [activeMdHeadingId, setActiveMdHeadingId] = useState<string | null>(
    content.toc?.[0]?.id ?? null
  );

  // Progress & auto-save state
  const [progressPercent, setProgressPercent] = useState<number>(() => {
    if (book.format === "PDF") {
      return Math.round((currentPdfPage / totalPdfPages) * 100);
    }
    if (initialProgress.progressPercent > 0) {
      return initialProgress.progressPercent;
    }
    return totalChapters > 1 ? Math.round((currentChapterIndex / totalChapters) * 100) : 0;
  });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");

  // Drawers & notes
  const [tocOpen, setTocOpen] = useState<boolean>(false);
  const [notesOpen, setNotesOpen] = useState<boolean>(false);
  const [notes, setNotes] = useState<ReadingNoteItem[]>(initialNotes);
  const [composerOpen, setComposerOpen] = useState<boolean>(false);
  const [composerType, setComposerType] = useState<NoteType>("NOTE");
  const [composerColor, setComposerColor] = useState<NoteColor>("YELLOW");
  const [composerExcerpt, setComposerExcerpt] = useState<string>("");
  const [composerContent, setComposerContent] = useState<string>("");
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);
  const [editNoteContent, setEditNoteContent] = useState<string>("");
  const [busyNote, setBusyNote] = useState<boolean>(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const proseRef = useRef<HTMLDivElement | null>(null);
  const readyToSaveRef = useRef<boolean>(false);
  const currentChapterIndexRef = useRef<number>(currentChapterIndex);
  currentChapterIndexRef.current = currentChapterIndex;
  const currentPdfPageRef = useRef<number>(currentPdfPage);
  currentPdfPageRef.current = currentPdfPage;
  const totalPdfPagesRef = useRef<number>(totalPdfPages);
  totalPdfPagesRef.current = totalPdfPages;
  const pendingSaveRef = useRef<{
    progressPercent: number;
    location: ReadingLocation;
  } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const themeCfg = THEME_STYLES[theme];

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  }, []);

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const payload = pendingSaveRef.current;
    if (!payload) return;
    pendingSaveRef.current = null;
    fetch("/api/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      keepalive: true,
      body: JSON.stringify({
        bookId: book.id,
        progressPercent: payload.progressPercent,
        location: payload.location,
      }),
    })
      .then((res) => {
        if (res.ok) {
          setSaveStatus("saved");
        }
      })
      .catch(() => {});
  }, [book.id]);

  const scheduleProgressSave = useCallback(
    (
      percent: number,
      location: ReadingLocation,
      delayMs = 500
    ) => {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      setProgressPercent(clamped);
      pendingSaveRef.current = {
        progressPercent: clamped,
        location,
      };

      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
      setSaveStatus("saving");
      saveTimerRef.current = setTimeout(() => {
        flushPendingSave();
      }, delayMs);
    },
    [flushPendingSave]
  );

  // Persist and load reader preferences
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
        if (
          typeof parsed.fontSize === "number" &&
          parsed.fontSize >= MIN_FONT_SIZE &&
          parsed.fontSize <= MAX_FONT_SIZE
        ) {
          setFontSize(parsed.fontSize);
        }
        if (
          typeof parsed.lineHeight === "number" &&
          LINE_HEIGHT_CYCLE.includes(parsed.lineHeight)
        ) {
          setLineHeight(parsed.lineHeight);
        }
        if (
          parsed.theme === "light" ||
          parsed.theme === "sepia" ||
          parsed.theme === "dark"
        ) {
          setTheme(parsed.theme);
        }
      }
    } catch {
      // ignore invalid localStorage JSON
    }
  }, []);

  function persistPrefs(next: Partial<ReaderPrefs>) {
    const merged: ReaderPrefs = {
      fontSize: next.fontSize ?? fontSize,
      lineHeight: next.lineHeight ?? lineHeight,
      theme: next.theme ?? theme,
    };
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(merged));
    } catch {
      // ignore storage errors
    }
  }

  function adjustFontSize(delta: number) {
    const next = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, fontSize + delta));
    setFontSize(next);
    persistPrefs({ fontSize: next });
  }

  function cycleLineHeight() {
    const idx = LINE_HEIGHT_CYCLE.indexOf(lineHeight);
    const next = LINE_HEIGHT_CYCLE[(idx + 1) % LINE_HEIGHT_CYCLE.length];
    setLineHeight(next);
    persistPrefs({ lineHeight: next });
  }

  function changeTheme(next: ReaderTheme) {
    setTheme(next);
    persistPrefs({ theme: next });
  }

  // Deep-link query params (?ch= / ?page=) & saved scroll restoration
  useEffect(() => {
    const urlTarget = parseInitialUrlTarget();

    if (book.format === "PDF") {
      if (urlTarget.page !== null) {
        const clamped = Math.min(totalPdfPages, Math.max(1, urlTarget.page));
        setCurrentPdfPage(clamped);
        setPdfJumpTarget({ page: clamped, nonce: Date.now() });
      }
      const timer = setTimeout(() => {
        readyToSaveRef.current = true;
      }, 400);
      return () => clearTimeout(timer);
    }

    if (book.format === "EPUB" || book.format === "TXT" || book.format === "MOBI") {
      if (urlTarget.ch !== null) {
        const clamped = Math.min(totalChapters - 1, Math.max(0, urlTarget.ch));
        setCurrentChapterIndex(clamped);
        if (clamped !== initialProgress.location.chapterIndex) {
          scheduleProgressSave(
            Math.round(((clamped + 1) / totalChapters) * 100),
            {
              chapterIndex: clamped,
              chapterId: chapters[clamped]?.id,
              scrollRatio: 0,
              lastChapterTitle: chapters[clamped]?.title,
            },
            300
          );
        }
      }

      const restoreScrollRatio =
        urlTarget.ch === null ||
        urlTarget.ch === initialProgress.location.chapterIndex
          ? initialProgress.location.scrollRatio ?? 0
          : 0;

      const timer = setTimeout(() => {
        const el = scrollContainerRef.current;
        if (el && restoreScrollRatio > 0) {
          const maxScroll = el.scrollHeight - el.clientHeight;
          if (maxScroll > 0) {
            el.scrollTop = maxScroll * restoreScrollRatio;
          }
        }
        readyToSaveRef.current = true;
      }, 180);
      return () => clearTimeout(timer);
    }

    // Markdown: restore scrollRatio or jump to heading
    const savedRatio = initialProgress.location.scrollRatio ?? 0;
    const timer = setTimeout(() => {
      const el = scrollContainerRef.current;
      if (el && savedRatio > 0) {
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (maxScroll > 0) {
          el.scrollTop = maxScroll * savedRatio;
        }
      }
      readyToSaveRef.current = true;
    }, 180);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flush progress on page leave / tab switch
  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === "hidden") {
        flushPendingSave();
      }
    }
    window.addEventListener("beforeunload", flushPendingSave);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("beforeunload", flushPendingSave);
      document.removeEventListener("visibilitychange", handleVisibility);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  const jumpToChapter = useCallback(
    (nextIndex: number, scrollRatio?: number) => {
      const clamped = Math.min(totalChapters - 1, Math.max(0, nextIndex));
      if (clamped === currentChapterIndexRef.current) {
        if (typeof scrollRatio === "number" && scrollContainerRef.current) {
          const el = scrollContainerRef.current;
          const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
          el.scrollTo({ top: Math.round(maxScroll * scrollRatio), behavior: "smooth" });
        }
        return;
      }
      setCurrentChapterIndex(clamped);
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
      const ch = chapters[clamped];
      const pct = Math.round(((clamped + 1) / totalChapters) * 100);
      scheduleProgressSave(
        pct,
        {
          chapterIndex: clamped,
          chapterId: ch?.id,
          scrollRatio: typeof scrollRatio === "number" ? scrollRatio : 0,
          lastChapterTitle: ch?.title,
        },
        300
      );
    },
    [chapters, totalChapters, scheduleProgressSave]
  );

  const jumpToMdHeading = useCallback(
    (headingId: string) => {
      setActiveMdHeadingId(headingId);
      setTocOpen(false);
      const targetEl = proseRef.current?.querySelector(`#${headingId}`);
      const container = scrollContainerRef.current;
      if (targetEl instanceof HTMLElement && container) {
        const offset = targetEl.offsetTop - 24;
        container.scrollTo({ top: Math.max(0, offset), behavior: "smooth" });
      }
    },
    []
  );

  // Keyboard navigation for chapters & PDF pages
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (book.format === "PDF") {
        if (e.key === "ArrowLeft") {
          const next = Math.max(1, currentPdfPageRef.current - 1);
          setCurrentPdfPage(next);
          setPdfJumpTarget({ page: next, nonce: Date.now() });
        } else if (e.key === "ArrowRight") {
          const next = Math.min(
            totalPdfPagesRef.current,
            currentPdfPageRef.current + 1
          );
          setCurrentPdfPage(next);
          setPdfJumpTarget({ page: next, nonce: Date.now() });
        }
      } else if (
        book.format === "EPUB" ||
        book.format === "TXT" ||
        book.format === "MOBI"
      ) {
        if (e.key === "ArrowLeft") {
          jumpToChapter(currentChapterIndexRef.current - 1);
        } else if (e.key === "ArrowRight") {
          jumpToChapter(currentChapterIndexRef.current + 1);
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [book.format, jumpToChapter]);

  const handleContentScroll = useCallback(() => {
    if (!readyToSaveRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 0) return;

    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));

    if (book.format === "MD") {
      scheduleProgressSave(
        Math.round(ratio * 100),
        {
          scrollRatio: Number(ratio.toFixed(4)),
          lastChapterTitle: book.title,
        },
        650
      );
      return;
    }

    const idx = currentChapterIndexRef.current;
    const ch = chapters[idx];
    const pct = Math.round(((idx + ratio) / totalChapters) * 100);
    scheduleProgressSave(
      pct,
      {
        chapterIndex: idx,
        chapterId: ch?.id,
        scrollRatio: Number(ratio.toFixed(4)),
        lastChapterTitle: ch?.title,
      },
      650
    );
  }, [book.format, book.title, chapters, totalChapters, scheduleProgressSave]);

  const handlePdfPageChange = useCallback(
    (pageNumber: number, numPages: number) => {
      if (!readyToSaveRef.current && pageNumber === currentPdfPageRef.current) {
        setCurrentPdfPage(pageNumber);
        return;
      }
      setCurrentPdfPage(pageNumber);
      const pct =
        numPages > 0 ? Math.round((pageNumber / numPages) * 100) : 0;
      scheduleProgressSave(
        pct,
        {
          pageNumber,
          totalPages: numPages,
          lastChapterTitle: `第 ${pageNumber} / ${numPages} 页`,
        },
        350
      );
    },
    [scheduleProgressSave]
  );

  const currentLocation = useMemo<ReadingLocation>(() => {
    if (book.format === "PDF") {
      return {
        pageNumber: currentPdfPage,
        totalPages: totalPdfPages,
        lastChapterTitle: `第 ${currentPdfPage} / ${totalPdfPages} 页`,
      };
    }
    if (book.format === "MD") {
      const heading = content.toc?.find((t) => t.id === activeMdHeadingId);
      const el = scrollContainerRef.current;
      const maxScroll = el ? el.scrollHeight - el.clientHeight : 0;
      const ratio = maxScroll > 0 && el ? el.scrollTop / maxScroll : 0;
      return {
        chapterId: activeMdHeadingId ?? undefined,
        scrollRatio: Number(ratio.toFixed(4)),
        lastChapterTitle: heading?.title ?? book.title,
      };
    }
    const ch = chapters[currentChapterIndex];
    const el = scrollContainerRef.current;
    const maxScroll = el ? el.scrollHeight - el.clientHeight : 0;
    const ratio = maxScroll > 0 && el ? el.scrollTop / maxScroll : 0;
    return {
      chapterIndex: currentChapterIndex,
      chapterId: ch?.id,
      scrollRatio: Number(ratio.toFixed(4)),
      lastChapterTitle: ch?.title,
    };
  }, [
    book.format,
    book.title,
    chapters,
    content.toc,
    currentChapterIndex,
    currentPdfPage,
    totalPdfPages,
    activeMdHeadingId,
  ]);

  function captureSelectedText(): string {
    if (typeof window === "undefined") return "";
    const sel = window.getSelection()?.toString().trim() ?? "";
    return sel.slice(0, 500);
  }

  async function handleQuickAddBookmark() {
    setNoteError(null);
    const selected = captureSelectedText();
    const loc = currentLocation;
    const locationLabel =
      book.format === "PDF"
        ? `第 ${loc.pageNumber} 页`
        : loc.lastChapterTitle || book.title;
    const defaultContent = selected
      ? `书签摘录：${selected.slice(0, 80)}`
      : `书签 · ${locationLabel}`;

    setBusyNote(true);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookId: book.id,
          type: "BOOKMARK",
          location: loc,
          selectedText: selected || null,
          content: defaultContent,
          color: "YELLOW",
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { note: ReadingNoteItem };
        setNotes((prev) => [data.note, ...prev]);
        showToast("书签已保存");
      } else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(data.error || "添加书签失败");
      }
    } finally {
      setBusyNote(false);
    }
  }

  function openNewNoteComposer() {
    const selected = captureSelectedText();
    setNotesOpen(true);
    setComposerOpen(true);
    setNoteError(null);
    setComposerType(selected ? "HIGHLIGHT" : "NOTE");
    setComposerColor("YELLOW");
    setComposerExcerpt(selected);
    setComposerContent("");
  }

  async function handleCreateNote(e: React.FormEvent) {
    e.preventDefault();
    if (!composerContent.trim()) {
      setNoteError("请输入笔记内容");
      return;
    }
    setBusyNote(true);
    setNoteError(null);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookId: book.id,
          type: composerType,
          location: currentLocation,
          selectedText: composerExcerpt.trim() || null,
          content: composerContent.trim(),
          color: composerColor,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        note?: ReadingNoteItem;
        error?: string;
      };
      if (!res.ok || !data.note) {
        setNoteError(data.error || "保存笔记失败");
        return;
      }
      setNotes((prev) => [data.note!, ...prev]);
      setComposerContent("");
      setComposerExcerpt("");
      setComposerOpen(false);
      showToast("笔记已保存");
    } finally {
      setBusyNote(false);
    }
  }

  async function handleUpdateNote(noteId: number) {
    if (!editNoteContent.trim()) return;
    setBusyNote(true);
    setNoteError(null);
    try {
      const res = await fetch(`/api/notes/${noteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: editNoteContent.trim() }),
      });
      if (res.ok) {
        const data = (await res.json()) as { note: ReadingNoteItem };
        setNotes((prev) => prev.map((n) => (n.id === noteId ? data.note : n)));
        setEditingNoteId(null);
      }
    } finally {
      setBusyNote(false);
    }
  }

  async function handleDeleteNote(noteId: number) {
    setBusyNote(true);
    try {
      const res = await fetch(`/api/notes/${noteId}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setNotes((prev) => prev.filter((n) => n.id !== noteId));
        if (editingNoteId === noteId) setEditingNoteId(null);
      }
    } finally {
      setBusyNote(false);
    }
  }

  function jumpToNoteLocation(note: ReadingNoteItem) {
    if (book.format === "PDF" && typeof note.location.pageNumber === "number") {
      const page = Math.min(totalPdfPages, Math.max(1, note.location.pageNumber));
      setCurrentPdfPage(page);
      setPdfJumpTarget({ page, nonce: Date.now() });
      setNotesOpen(false);
      return;
    }

    if (book.format === "MD") {
      if (note.location.chapterId) {
        jumpToMdHeading(note.location.chapterId);
      } else if (typeof note.location.scrollRatio === "number") {
        const el = scrollContainerRef.current;
        if (el) {
          const maxScroll = el.scrollHeight - el.clientHeight;
          el.scrollTop = maxScroll * note.location.scrollRatio;
        }
      }
      setNotesOpen(false);
      return;
    }

    if (typeof note.location.chapterIndex === "number") {
      jumpToChapter(note.location.chapterIndex, note.location.scrollRatio);
      setNotesOpen(false);
    }
  }

  const currentChapter = chapters[currentChapterIndex] ?? chapters[0] ?? null;

  function renderChapterNavBar(position: "top" | "bottom") {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-3 ${themeCfg.border} ${
          position === "top" ? "border-b pb-4 mb-6" : "border-t pt-6 mt-10"
        }`}
      >
        <button
          type="button"
          disabled={currentChapterIndex <= 0}
          onClick={() => jumpToChapter(currentChapterIndex - 1)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${themeCfg.idleBtn}`}
        >
          <ChevronLeft className="h-4 w-4" />
          <span>上一章</span>
        </button>

        <span className={`text-xs font-medium ${themeCfg.muted}`}>
          第 {currentChapterIndex + 1} / {totalChapters} 章
          {currentChapter ? ` · ${currentChapter.title}` : ""}
        </span>

        <button
          type="button"
          disabled={currentChapterIndex >= totalChapters - 1}
          onClick={() => jumpToChapter(currentChapterIndex + 1)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${themeCfg.idleBtn}`}
        >
          <span>下一章</span>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className={`flex h-screen flex-col overflow-hidden ${themeCfg.pageBg}`}>
      {/* Top Reader Bar */}
      <header
        className={`z-30 flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-4 ${themeCfg.barBg} ${themeCfg.border}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href={`/books/${book.id}`}
            className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>返回详情</span>
          </Link>

          <span className="hidden rounded bg-indigo-600/15 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 sm:inline dark:bg-indigo-400/20 dark:text-indigo-300">
            {book.format}
          </span>

          <h1 className="truncate font-serif text-sm font-bold sm:text-base">
            {book.title}
          </h1>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setTocOpen((v) => !v);
              setNotesOpen(false);
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              tocOpen ? themeCfg.activeBtn : themeCfg.idleBtn
            }`}
          >
            <List className="h-3.5 w-3.5" />
            <span>目录</span>
          </button>

          {book.format !== "PDF" && (
            <>
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-current/10 p-0.5">
                <button
                  type="button"
                  onClick={() => adjustFontSize(-2)}
                  disabled={fontSize <= MIN_FONT_SIZE}
                  title="缩小字号"
                  className={`rounded-md px-2 py-1 text-xs font-semibold disabled:opacity-40 ${themeCfg.idleBtn}`}
                >
                  A-
                </button>
                <span className={`px-1 text-[11px] ${themeCfg.muted}`}>
                  {fontSize}px
                </span>
                <button
                  type="button"
                  onClick={() => adjustFontSize(2)}
                  disabled={fontSize >= MAX_FONT_SIZE}
                  title="放大字号"
                  className={`rounded-md px-2 py-1 text-xs font-semibold disabled:opacity-40 ${themeCfg.idleBtn}`}
                >
                  A+
                </button>
              </div>

              <button
                type="button"
                onClick={cycleLineHeight}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
              >
                行距 {lineHeight}
              </button>
            </>
          )}

          {/* Theme Switcher */}
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-current/10 p-0.5">
            {(["light", "sepia", "dark"] as ReaderTheme[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => changeTheme(t)}
                className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                  theme === t ? themeCfg.activeBtn : themeCfg.idleBtn
                }`}
              >
                {THEME_STYLES[t].label}
              </button>
            ))}
          </div>

          {/* Quick Bookmark / Note / Drawer */}
          <button
            type="button"
            disabled={busyNote}
            onClick={handleQuickAddBookmark}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
          >
            <Bookmark className="h-3.5 w-3.5" />
            <span>添加书签</span>
          </button>

          <button
            type="button"
            onClick={openNewNoteComposer}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新增笔记</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNotesOpen((v) => !v);
              setTocOpen(false);
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
              notesOpen ? themeCfg.activeBtn : themeCfg.idleBtn
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>书签与笔记 ({notes.length})</span>
          </button>

          {/* Live Progress & Auto-Save Status */}
          <div className={`ml-1 flex items-center gap-2 pl-2 text-xs ${themeCfg.muted}`}>
            <span className="font-semibold">已读 {progressPercent}%</span>
            <span className="hidden items-center gap-1 sm:inline-flex">
              {saveStatus === "saving" ? (
                <span>保存中...</span>
              ) : saveStatus === "error" ? (
                <span className="text-rose-500">保存失败</span>
              ) : saveStatus === "saved" ? (
                <>
                  <Check className="h-3 w-3 text-emerald-500" />
                  <span>已自动保存</span>
                </>
              ) : (
                <span>进度已同步</span>
              )}
            </span>
          </div>
        </div>
      </header>

      {/* Optional Toast */}
      {toast && (
        <div className="pointer-events-none fixed right-5 top-16 z-50 rounded-full bg-slate-900 px-4 py-1.5 text-xs font-medium text-white shadow-lg">
          {toast}
        </div>
      )}

      {/* Main Reader Workspace */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* TOC Drawer */}
        {tocOpen && (
          <>
            <div
              className="fixed inset-0 z-20 bg-black/20 lg:hidden"
              onClick={() => setTocOpen(false)}
            />
            <aside
              className={`z-30 flex w-72 shrink-0 flex-col border-r shadow-lg lg:static lg:shadow-none ${themeCfg.barBg} ${themeCfg.border}`}
            >
              <div
                className={`flex items-center justify-between border-b px-4 py-3 ${themeCfg.border}`}
              >
                <span className="font-serif text-sm font-bold">
                  {book.format === "PDF"
                    ? "页码导航"
                    : `目录（${content.toc.length || totalChapters}）`}
                </span>
                <button
                  type="button"
                  onClick={() => setTocOpen(false)}
                  className={`rounded-md p-1 ${themeCfg.idleBtn}`}
                  aria-label="关闭目录"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-1 overflow-y-auto p-3">
                {book.format === "PDF" ? (
                  <div className="grid grid-cols-4 gap-1.5">
                    {Array.from({ length: totalPdfPages }, (_, idx) => {
                      const p = idx + 1;
                      const active = p === currentPdfPage;
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => {
                            setCurrentPdfPage(p);
                            setPdfJumpTarget({ page: p, nonce: Date.now() });
                            setTocOpen(false);
                          }}
                          className={`rounded-lg py-2 text-xs font-medium ${
                            active ? themeCfg.activeBtn : themeCfg.idleBtn
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                  </div>
                ) : content.toc.length === 0 ? (
                  <p className={`p-3 text-xs ${themeCfg.muted}`}>暂无目录项</p>
                ) : (
                  content.toc.map((item) => {
                    const isMd = book.format === "MD";
                    const active = isMd
                      ? activeMdHeadingId === item.id
                      : currentChapterIndex === item.index;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          if (isMd) {
                            jumpToMdHeading(item.id);
                          } else {
                            jumpToChapter(item.index);
                            if (window.innerWidth < 1024) setTocOpen(false);
                          }
                        }}
                        className={`flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                          active ? themeCfg.activeBtn : themeCfg.idleBtn
                        }`}
                      >
                        {!isMd && (
                          <span className="shrink-0 opacity-65">
                            {item.index + 1}.
                          </span>
                        )}
                        <span className="line-clamp-2 flex-1 font-medium">
                          {item.title}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>
          </>
        )}

        {/* Reading Surface */}
        <main className="relative min-w-0 flex-1 overflow-hidden">
          {book.format === "PDF" ? (
            <PdfCanvasReader
              fileUrl={fileUrl}
              initialPage={currentPdfPage}
              fallbackTotalPages={totalPdfPages}
              jumpTarget={pdfJumpTarget}
              onPageChange={handlePdfPageChange}
            />
          ) : (
            <div
              ref={scrollContainerRef}
              onScroll={handleContentScroll}
              className="h-full overflow-y-auto px-4 py-6 sm:px-8 sm:py-8"
            >
              <article
                className={`mx-auto max-w-3xl rounded-2xl px-6 py-8 sm:px-12 sm:py-10 ${themeCfg.proseSurface}`}
              >
                {book.format === "MD" ? (
                  <div
                    ref={proseRef}
                    className="ebook-prose font-serif"
                    style={{ fontSize: `${fontSize}px`, lineHeight }}
                    dangerouslySetInnerHTML={{
                      __html:
                        chapters[0]?.html ||
                        "<p>此 Markdown 文档暂无正文内容。</p>",
                    }}
                  />
                ) : (
                  <>
                    {renderChapterNavBar("top")}
                    {currentChapter && (
                      <>
                        {!/<h[12]\b/i.test(currentChapter.html) && (
                          <h2 className="mb-6 text-center font-serif text-2xl font-bold">
                            {currentChapter.title}
                          </h2>
                        )}
                        <div
                          className="ebook-prose font-serif"
                          style={{ fontSize: `${fontSize}px`, lineHeight }}
                          dangerouslySetInnerHTML={{
                            __html: currentChapter.html,
                          }}
                        />
                      </>
                    )}
                    {renderChapterNavBar("bottom")}
                  </>
                )}
              </article>
            </div>
          )}
        </main>

        {/* Bookmarks & Notes Drawer */}
        {notesOpen && (
          <>
            <div
              className="fixed inset-0 z-20 bg-black/20 lg:hidden"
              onClick={() => setNotesOpen(false)}
            />
            <aside
              className={`z-30 flex w-80 shrink-0 flex-col border-l shadow-lg sm:w-96 lg:static lg:shadow-none ${themeCfg.barBg} ${themeCfg.border}`}
            >
              <div
                className={`flex items-center justify-between border-b px-4 py-3 ${themeCfg.border}`}
              >
                <span className="font-serif text-sm font-bold">
                  书签与笔记（{notes.length}）
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setComposerOpen((v) => !v);
                      setNoteError(null);
                    }}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium ${themeCfg.activeBtn}`}
                  >
                    {composerOpen ? "收起" : "+ 新建"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotesOpen(false)}
                    className={`rounded-md p-1 ${themeCfg.idleBtn}`}
                    aria-label="关闭书签与笔记"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Note Composer */}
              {composerOpen && (
                <form
                  onSubmit={handleCreateNote}
                  className={`space-y-2.5 border-b p-4 text-xs ${themeCfg.border}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      {NOTE_TYPES.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setComposerType(t)}
                          className={`rounded-md px-2 py-1 font-medium ${
                            composerType === t
                              ? themeCfg.activeBtn
                              : themeCfg.idleBtn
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
                          aria-label={`标记色 ${c}`}
                          onClick={() => setComposerColor(c)}
                          className={`h-4 w-4 rounded-full ${
                            NOTE_COLOR_STYLES[c].dot
                          } ${
                            composerColor === c
                              ? "ring-2 ring-indigo-600 ring-offset-1"
                              : ""
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  <p className={`text-[11px] ${themeCfg.muted}`}>
                    记录位置：
                    {book.format === "PDF"
                      ? `第 ${currentPdfPage} / ${totalPdfPages} 页`
                      : currentLocation.lastChapterTitle || book.title}
                  </p>

                  <input
                    type="text"
                    value={composerExcerpt}
                    onChange={(e) => setComposerExcerpt(e.target.value)}
                    placeholder="摘录原文（可选，划词时自动填充）"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                  />

                  <textarea
                    rows={3}
                    required
                    value={composerContent}
                    onChange={(e) => setComposerContent(e.target.value)}
                    placeholder="写下你的心得、批注或书签备注..."
                    className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
                  />

                  {noteError && (
                    <p className="text-xs text-rose-600">{noteError}</p>
                  )}

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setComposerOpen(false)}
                      className={`rounded-lg px-3 py-1.5 font-medium ${themeCfg.idleBtn}`}
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={busyNote}
                      className="rounded-lg bg-indigo-600 px-3.5 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
                    >
                      {busyNote ? "保存中..." : "保存笔记"}
                    </button>
                  </div>
                </form>
              )}

              {/* Notes List */}
              <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
                {notes.length === 0 ? (
                  <div className={`py-12 text-center text-xs ${themeCfg.muted}`}>
                    暂无书签或笔记，点击上方「添加书签」或「新增笔记」开始记录。
                  </div>
                ) : (
                  notes.map((note) => {
                    const colorStyle = NOTE_COLOR_STYLES[note.color];
                    const isEditing = editingNoteId === note.id;
                    return (
                      <div
                        key={note.id}
                        className={`rounded-xl border p-3.5 text-slate-800 ${colorStyle.bg} ${colorStyle.border}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px]">
                            <span
                              className={`h-2.5 w-2.5 rounded-full ${colorStyle.dot}`}
                            />
                            <span className="rounded bg-white/80 px-1.5 py-0.5 font-semibold text-slate-700">
                              {NOTE_TYPE_LABELS[note.type]}
                            </span>
                            <span className="text-slate-500">
                              {formatNoteLocationLabel(note)}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => jumpToNoteLocation(note)}
                            className="text-[11px] font-medium text-indigo-700 hover:underline"
                          >
                            跳转 →
                          </button>
                        </div>

                        {note.selectedText && (
                          <blockquote className="mt-2 border-l-2 border-slate-400/70 pl-2 text-xs italic text-slate-600">
                            “{note.selectedText}”
                          </blockquote>
                        )}

                        {isEditing ? (
                          <div className="mt-2 space-y-2">
                            <textarea
                              rows={2}
                              value={editNoteContent}
                              onChange={(e) =>
                                setEditNoteContent(e.target.value)
                              }
                              className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingNoteId(null)}
                                className="rounded bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={busyNote}
                                onClick={() => handleUpdateNote(note.id)}
                                className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white"
                              >
                                保存
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-800">
                              {note.content}
                            </p>
                            <div className="mt-2 flex items-center justify-end gap-2 border-t border-black/5 pt-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(note.id);
                                  setEditNoteContent(note.content);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                              >
                                <Edit3 className="h-3 w-3" />
                                编辑
                              </button>
                              <button
                                type="button"
                                disabled={busyNote}
                                onClick={() => handleDeleteNote(note.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 hover:text-rose-700"
                              >
                                <Trash2 className="h-3 w-3" />
                                删除
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </aside>
          </>
        )}
      </div>
    </div>
  );
}
