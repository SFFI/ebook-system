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
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { PdfCanvasReader } from "@/components/reader/PdfCanvasReader";
import { BookShareModal } from "@/components/BookShareModal";
import { NOTE_COLOR_STYLES, NOTE_TYPE_LABELS } from "@/lib/format";
import { NOTE_COLORS, NOTE_TYPES } from "@/lib/types";
import type {
  BookItem,
  EbookChapter,
  NoteColor,
  NoteType,
  ParsedEbookContent,
  ReadingLocation,
  ReadingNoteItem,
} from "@/lib/types";

type ReaderTheme = "light" | "sepia" | "dark";
type ReadingMode = "scroll" | "page";
type SaveStatus = "idle" | "saving" | "saved" | "error";

interface ReaderPrefs {
  fontSize: number;
  lineHeight: number;
  theme: ReaderTheme;
  readingMode?: ReadingMode;
}

interface EbookReaderClientProps {
  book: BookItem;
  content: ParsedEbookContent;
  fileUrl: string;
  isAuthenticated?: boolean;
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
const MAX_CLIENT_CHAPTER_CACHE = 24;
const LARGE_CHAPTER_HTML_THRESHOLD = 60_000;
const INITIAL_PARAGRAPH_WINDOW = 120;
const PARAGRAPH_LOAD_BATCH = 120;
const MAX_SINGLE_PARAGRAPH_CHARS = 16_000;

function splitChapterHtmlBlocks(html: string): string[] | null {
  if (!html || html.length <= LARGE_CHAPTER_HTML_THRESHOLD) {
    return null;
  }

  const blocks: string[] = [];
  const rawParts = html.split("</p>");
  for (let i = 0; i < rawParts.length; i++) {
    const raw = rawParts[i];
    if (!raw.trim()) continue;
    const part = `${raw}</p>`;
    if (part.length <= MAX_SINGLE_PARAGRAPH_CHARS) {
      blocks.push(part);
      continue;
    }

    // Pathological single huge paragraph without newlines: slice inner text into safe <p> blocks
    const openTagEnd = part.indexOf(">");
    const inner =
      openTagEnd !== -1 && part.endsWith("</p>")
        ? part.slice(openTagEnd + 1, -4)
        : part;
    for (let pos = 0; pos < inner.length; pos += MAX_SINGLE_PARAGRAPH_CHARS) {
      blocks.push(`<p>${inner.slice(pos, pos + MAX_SINGLE_PARAGRAPH_CHARS)}</p>`);
    }
  }
  return blocks.length > 0 ? blocks : null;
}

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
  isAuthenticated = true,
  initialProgress,
  initialNotes,
}: EbookReaderClientProps) {
  const isLazyChapters = Boolean(content.lazyChapters);
  const chapters = content.chapters ?? [];
  const totalChapters = Math.max(
    1,
    isLazyChapters ? content.toc?.length || chapters.length : chapters.length
  );
  const totalPdfPages = Math.max(
    1,
    content.totalPages ?? initialProgress.location.totalPages ?? 1
  );

  const getChapterMeta = useCallback(
    (idx: number): { id?: string; title?: string; index: number } | undefined => {
      if (idx < 0 || idx >= totalChapters) return undefined;
      if (isLazyChapters) {
        const entry = content.toc?.[idx];
        return {
          id: entry?.id ?? `txt-ch-${idx}`,
          title: entry?.title ?? `第 ${idx + 1} 节`,
          index: idx,
        };
      }
      const ch = chapters[idx];
      return ch ? { id: ch.id, title: ch.title, index: ch.index } : undefined;
    },
    [chapters, content.toc, isLazyChapters, totalChapters]
  );

  // Reader display preferences
  const [fontSize, setFontSize] = useState<number>(18);
  const [lineHeight, setLineHeight] = useState<number>(1.85);
  const [theme, setTheme] = useState<ReaderTheme>("light");
  const [readingMode, setReadingMode] = useState<ReadingMode>("scroll");
  const [chapterPageIndex, setChapterPageIndex] = useState<number>(0);
  const [pageMetrics, setPageMetrics] = useState<{
    pageWidth: number;
    pageGap: number;
    pageHeight: number;
    totalPages: number;
  }>({ pageWidth: 640, pageGap: 64, pageHeight: 480, totalPages: 1 });
  const chapterPageIndexRef = useRef<number>(0);
  chapterPageIndexRef.current = chapterPageIndex;
  const pageMetricsRef = useRef(pageMetrics);
  pageMetricsRef.current = pageMetrics;
  const paginatedViewportRef = useRef<HTMLDivElement | null>(null);
  const paginatedContentRef = useRef<HTMLDivElement | null>(null);

  // Navigation state
  const [currentChapterIndex, setCurrentChapterIndex] = useState<number>(() => {
    if (isLazyChapters && chapters.length > 0) {
      return Math.min(totalChapters - 1, Math.max(0, chapters[0].index));
    }
    const saved = initialProgress.location.chapterIndex;
    if (typeof saved === "number" && saved >= 0 && saved < totalChapters) {
      return saved;
    }
    return 0;
  });
  const [loadedChapters, setLoadedChapters] = useState<
    Record<number, EbookChapter>
  >(() => {
    const map: Record<number, EbookChapter> = {};
    for (const ch of chapters) {
      map[ch.index] = ch;
    }
    return map;
  });
  const [loadingChapter, setLoadingChapter] = useState<boolean>(false);
  const [chapterLoadError, setChapterLoadError] = useState<string | null>(null);
  const [visibleBlockCount, setVisibleBlockCount] = useState<number>(
    INITIAL_PARAGRAPH_WINDOW
  );
  const [tocSearch, setTocSearch] = useState<string>("");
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
  const [shareOpen, setShareOpen] = useState<boolean>(false);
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

  // Mobile quick-nav popup (tap screen center): auto-hides after 4s
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const mobileNavTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (mobileNavTimerRef.current) window.clearTimeout(mobileNavTimerRef.current);
    };
  }, []);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const proseRef = useRef<HTMLDivElement | null>(null);
  const readyToSaveRef = useRef<boolean>(false);
  const chapterCacheRef = useRef<Map<number, EbookChapter>>(new Map());
  if (chapterCacheRef.current.size === 0) {
    for (const ch of chapters) {
      chapterCacheRef.current.set(ch.index, ch);
    }
  }
  const chapterAbortRef = useRef<AbortController | null>(null);
  const prefetchingRef = useRef<Set<number>>(new Set());
  const scrollRafRef = useRef<number | null>(null);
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

  const putChapterInCache = useCallback((chapter: EbookChapter) => {
    const cache = chapterCacheRef.current;
    if (cache.has(chapter.index)) {
      cache.delete(chapter.index);
    }
    cache.set(chapter.index, chapter);
    while (cache.size > MAX_CLIENT_CHAPTER_CACHE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined || oldestKey === chapter.index) break;
      cache.delete(oldestKey);
    }
    setLoadedChapters((prev) => ({
      ...prev,
      [chapter.index]: chapter,
    }));
  }, []);

  const prefetchChapter = useCallback(
    async (index: number) => {
      if (
        !isLazyChapters ||
        index < 0 ||
        index >= totalChapters ||
        chapterCacheRef.current.has(index) ||
        prefetchingRef.current.has(index)
      ) {
        return;
      }
      prefetchingRef.current.add(index);
      try {
        const res = await fetch(
          `/api/books/${book.publicId}/chapter?index=${index}`,
          {
            credentials: "include",
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { chapter?: EbookChapter };
        if (data.chapter) {
          putChapterInCache(data.chapter);
        }
      } catch {
        // ignore background prefetch errors
      } finally {
        prefetchingRef.current.delete(index);
      }
    },
    [book.id, isLazyChapters, putChapterInCache, totalChapters]
  );

  const themeCfg = THEME_STYLES[theme];

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  }, []);

  const flushPendingSave = useCallback(() => {
    if (!isAuthenticated) return;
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
  }, [book.id, isAuthenticated]);

  const scheduleProgressSave = useCallback(
    (
      percent: number,
      location: ReadingLocation,
      delayMs = 500
    ) => {
      if (!isAuthenticated) return;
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
    [flushPendingSave, isAuthenticated]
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
        if (parsed.readingMode === "scroll" || parsed.readingMode === "page") {
          setReadingMode(parsed.readingMode);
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
      readingMode: next.readingMode ?? readingMode,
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

  function changeReadingMode(next: ReadingMode) {
    setReadingMode(next);
    setChapterPageIndex(0);
    persistPrefs({ readingMode: next });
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

    if (
      book.format === "EPUB" ||
      book.format === "TXT" ||
      book.format === "MOBI" ||
      book.format === "AZW3"
    ) {
      if (urlTarget.ch !== null) {
        const clamped = Math.min(totalChapters - 1, Math.max(0, urlTarget.ch));
        setCurrentChapterIndex(clamped);
        if (clamped !== initialProgress.location.chapterIndex) {
          const meta = getChapterMeta(clamped);
          scheduleProgressSave(
            Math.round(((clamped + 1) / totalChapters) * 100),
            {
              chapterIndex: clamped,
              chapterId: meta?.id,
              scrollRatio: 0,
              lastChapterTitle: meta?.title,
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

  // Flush progress & abort pending requests on unmount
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
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      chapterAbortRef.current?.abort();
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // Background pre-fetch adjacent chapters for lazy TXT books
  useEffect(() => {
    if (!isLazyChapters || book.format !== "TXT") return;
    const timer = setTimeout(() => {
      void prefetchChapter(currentChapterIndex + 1);
      if (currentChapterIndex > 0) {
        void prefetchChapter(currentChapterIndex - 1);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [book.format, book.publicId, currentChapterIndex, isLazyChapters, prefetchChapter]);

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

      const commitChapter = () => {
        setVisibleBlockCount(INITIAL_PARAGRAPH_WINDOW);
        setChapterPageIndex(0);
        setCurrentChapterIndex(clamped);
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = 0;
        }
        const meta = getChapterMeta(clamped);
        const pct = Math.round(((clamped + 1) / totalChapters) * 100);
        scheduleProgressSave(
          pct,
          {
            chapterIndex: clamped,
            chapterId: meta?.id,
            scrollRatio: typeof scrollRatio === "number" ? scrollRatio : 0,
            lastChapterTitle: meta?.title,
          },
          300
        );
      };

      if (!isLazyChapters || chapterCacheRef.current.has(clamped)) {
        chapterAbortRef.current?.abort();
        setLoadingChapter(false);
        setChapterLoadError(null);
        commitChapter();
        return;
      }

      chapterAbortRef.current?.abort();
      const controller = new AbortController();
      chapterAbortRef.current = controller;
      setLoadingChapter(true);
      setChapterLoadError(null);

      fetch(`/api/books/${book.publicId}/chapter?index=${clamped}`, {
        signal: controller.signal,
        credentials: "include",
      })
        .then(async (res) => {
          const data = (await res.json()) as {
            chapter?: EbookChapter;
            error?: string;
          };
          if (!res.ok || !data.chapter) {
            throw new Error(data.error || "加载章节失败");
          }
          putChapterInCache(data.chapter);
          setLoadingChapter(false);
          commitChapter();
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setLoadingChapter(false);
          setChapterLoadError(
            err instanceof Error ? err.message : "加载章节失败，请重试"
          );
        });
    },
    [
      book.publicId,
      getChapterMeta,
      isLazyChapters,
      putChapterInCache,
      totalChapters,
      scheduleProgressSave,
    ]
  );

  const activeChapter =
    loadedChapters[currentChapterIndex] ?? chapters[0] ?? null;

  const chapterBlocks = useMemo(() => {
    if (book.format === "PDF") return null;
    const rawHtml = activeChapter?.html ?? "";
    if (!rawHtml) return null;
    const threshold =
      readingMode === "page" ? 240_000 : LARGE_CHAPTER_HTML_THRESHOLD;
    if (rawHtml.length <= threshold) return null;
    return splitChapterHtmlBlocks(rawHtml);
  }, [activeChapter?.html, book.format, readingMode]);

  const displayedHtml = useMemo(() => {
    if (book.format === "PDF") return "";
    const fullHtml = activeChapter?.html ?? "";
    if (!chapterBlocks) return fullHtml;
    return chapterBlocks.slice(0, visibleBlockCount).join("\n");
  }, [
    activeChapter?.html,
    book.format,
    chapterBlocks,
    visibleBlockCount,
  ]);

  // Measure CSS multi-column pagination width/height & total pages in page-turn mode
  const measurePagination = useCallback(() => {
    if (readingMode !== "page" || book.format === "PDF") return;
    const viewport = paginatedViewportRef.current;
    const contentEl = paginatedContentRef.current;
    if (!viewport || !contentEl) return;

    const pageWidth = Math.max(240, Math.floor(viewport.clientWidth));
    const pageHeight = Math.max(200, Math.floor(viewport.clientHeight));
    if (pageWidth <= 0 || pageHeight <= 0) return;

    const pageGap = window.innerWidth >= 640 ? 64 : 40;
    contentEl.style.width = `${pageWidth}px`;
    contentEl.style.height = `${pageHeight}px`;
    contentEl.style.columnWidth = `${pageWidth}px`;
    contentEl.style.columnGap = `${pageGap}px`;

    const step = pageWidth + pageGap;
    const rawScrollW = contentEl.scrollWidth;
    const totalPages = Math.max(1, Math.ceil((rawScrollW + 4) / step));

    setPageMetrics((prev) =>
      prev.pageWidth === pageWidth &&
      prev.pageGap === pageGap &&
      prev.pageHeight === pageHeight &&
      prev.totalPages === totalPages
        ? prev
        : { pageWidth, pageGap, pageHeight, totalPages }
    );

    if (chapterPageIndexRef.current >= totalPages) {
      setChapterPageIndex(totalPages - 1);
    }

    // Expand giant >240KB chapter chunks automatically when nearing the paginated edge
    if (
      chapterBlocks &&
      visibleBlockCount < chapterBlocks.length &&
      chapterPageIndexRef.current + 3 >= totalPages
    ) {
      setVisibleBlockCount((prev) =>
        Math.min(chapterBlocks.length, prev + PARAGRAPH_LOAD_BATCH)
      );
    }
  }, [
    book.format,
    chapterBlocks,
    readingMode,
    visibleBlockCount,
  ]);

  useEffect(() => {
    if (readingMode !== "page" || book.format === "PDF") return;
    setChapterPageIndex(0);
  }, [readingMode, book.format, currentChapterIndex]);

  useEffect(() => {
    if (readingMode !== "page" || book.format === "PDF") return;
    const raf = window.requestAnimationFrame(() => {
      measurePagination();
      window.requestAnimationFrame(measurePagination);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [
    readingMode,
    book.format,
    currentChapterIndex,
    displayedHtml,
    fontSize,
    lineHeight,
    tocOpen,
    notesOpen,
    measurePagination,
  ]);

  useEffect(() => {
    if (readingMode !== "page" || book.format === "PDF") return;
    const viewport = paginatedViewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      measurePagination();
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [readingMode, book.format, measurePagination]);

  const goToPage = useCallback(
    (targetPage: number) => {
      const maxIdx = Math.max(0, pageMetricsRef.current.totalPages - 1);
      const clamped = Math.min(maxIdx, Math.max(0, targetPage));
      setChapterPageIndex(clamped);
      if (!readyToSaveRef.current) return;
      const idx = currentChapterIndexRef.current;
      const meta = getChapterMeta(idx);
      const pct = Math.round(
        ((idx + (clamped + 1) / Math.max(1, maxIdx + 1)) / totalChapters) * 100
      );
      scheduleProgressSave(
        pct,
        {
          chapterIndex: idx,
          chapterId: meta?.id,
          scrollRatio: Number(
            ((clamped + 1) / Math.max(1, maxIdx + 1)).toFixed(4)
          ),
          lastChapterTitle: meta?.title
            ? `${meta?.title}（第 ${clamped + 1}/${maxIdx + 1} 页）`
            : `第 ${clamped + 1} 页`,
        },
        300
      );
    },
    [getChapterMeta, scheduleProgressSave, totalChapters]
  );

  const goToNextPage = useCallback(() => {
    const curPage = chapterPageIndexRef.current;
    const maxIdx = Math.max(0, pageMetricsRef.current.totalPages - 1);
    if (curPage < maxIdx) {
      goToPage(curPage + 1);
      return;
    }
    if (currentChapterIndexRef.current < totalChapters - 1) {
      jumpToChapter(currentChapterIndexRef.current + 1);
    }
  }, [goToPage, jumpToChapter, totalChapters]);

  const goToPrevPage = useCallback(() => {
    const curPage = chapterPageIndexRef.current;
    if (curPage > 0) {
      goToPage(curPage - 1);
      return;
    }
    if (currentChapterIndexRef.current > 0) {
      jumpToChapter(currentChapterIndexRef.current - 1);
    }
  }, [goToPage, jumpToChapter]);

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
      } else if (book.format === "MD") {
        if (readingMode === "page") {
          if (e.key === "ArrowLeft") {
            goToPrevPage();
          } else if (e.key === "ArrowRight") {
            goToNextPage();
          }
        }
      } else if (
        book.format === "EPUB" ||
        book.format === "TXT" ||
        book.format === "MOBI" ||
        book.format === "AZW3"
      ) {
        if (readingMode === "page") {
          if (e.key === "ArrowLeft") {
            goToPrevPage();
          } else if (e.key === "ArrowRight") {
            goToNextPage();
          }
        } else if (e.key === "ArrowLeft") {
          jumpToChapter(currentChapterIndexRef.current - 1);
        } else if (e.key === "ArrowRight") {
          jumpToChapter(currentChapterIndexRef.current + 1);
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [book.format, goToNextPage, goToPrevPage, jumpToChapter, readingMode]);

  const chapterHasHeading = useMemo(
    () => /<h[12]\b/i.test(displayedHtml),
    [displayedHtml]
  );

  const hasMoreBlocks = Boolean(
    chapterBlocks && visibleBlockCount < chapterBlocks.length
  );

  const loadMoreBlocks = useCallback(() => {
    if (!chapterBlocks || visibleBlockCount >= chapterBlocks.length) return;
    setVisibleBlockCount((prev) =>
      Math.min(chapterBlocks.length, prev + PARAGRAPH_LOAD_BATCH)
    );
  }, [chapterBlocks, visibleBlockCount]);

  const handleContentScroll = useCallback(() => {
    if (!readyToSaveRef.current) return;
    if (scrollRafRef.current !== null) return;

    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (!readyToSaveRef.current) return;
      const el = scrollContainerRef.current;
      if (!el) return;

      const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (
        chapterBlocks &&
        visibleBlockCount < chapterBlocks.length &&
        remaining < el.clientHeight * 1.5
      ) {
        setVisibleBlockCount((prev) =>
          Math.min(chapterBlocks.length, prev + PARAGRAPH_LOAD_BATCH)
        );
      }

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
      const meta = getChapterMeta(idx);
      const pct = Math.round(((idx + ratio) / totalChapters) * 100);
      scheduleProgressSave(
        pct,
        {
          chapterIndex: idx,
          chapterId: meta?.id,
          scrollRatio: Number(ratio.toFixed(4)),
          lastChapterTitle: meta?.title,
        },
        650
      );
    });
  }, [
    book.format,
    book.title,
    chapterBlocks,
    getChapterMeta,
    totalChapters,
    scheduleProgressSave,
    visibleBlockCount,
  ]);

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
    const meta = getChapterMeta(currentChapterIndex);
    const el = scrollContainerRef.current;
    const maxScroll = el ? el.scrollHeight - el.clientHeight : 0;
    const ratio = maxScroll > 0 && el ? el.scrollTop / maxScroll : 0;
    return {
      chapterIndex: currentChapterIndex,
      chapterId: meta?.id,
      scrollRatio: Number(ratio.toFixed(4)),
      lastChapterTitle: meta?.title,
    };
  }, [
    book.format,
    book.title,
    content.toc,
    currentChapterIndex,
    currentPdfPage,
    getChapterMeta,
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

  const currentChapterMeta = getChapterMeta(currentChapterIndex);

  const filteredToc = useMemo(() => {
    const list = content.toc ?? [];
    const q = tocSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        String(item.index + 1).includes(q)
    );
  }, [content.toc, tocSearch]);

  const armMobileNavTimer = () => {
    if (mobileNavTimerRef.current) window.clearTimeout(mobileNavTimerRef.current);
    mobileNavTimerRef.current = window.setTimeout(
      () => setMobileNavOpen(false),
      4000
    );
  };
  const hideMobileNav = () => {
    if (mobileNavTimerRef.current) window.clearTimeout(mobileNavTimerRef.current);
    setMobileNavOpen(false);
  };
  const showMobileNav = () => {
    setMobileNavOpen(true);
    armMobileNavTimer();
  };
  const toggleMobileNav = () => {
    if (mobileNavOpen) hideMobileNav();
    else showMobileNav();
  };

  // Shared disabled logic for page-turn buttons (footer + mobile popup)
  const canPrevPage = !(
    loadingChapter ||
    (chapterPageIndex === 0 && (book.format === "MD" || currentChapterIndex <= 0))
  );
  const canNextPage = !(
    loadingChapter ||
    (chapterPageIndex >= pageMetrics.totalPages - 1 &&
      (book.format === "MD" || currentChapterIndex >= totalChapters - 1))
  );

  // Mobile-only: tap the reading area to toggle the quick-nav popup.
  // Page mode keeps edge zones for prev/next; center toggles the popup.
  function handleWorkspaceTap(e: React.MouseEvent) {
    if (tocOpen || notesOpen) return;
    if (window.innerWidth >= 640) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest("a, button, input, textarea, select")) return;
    const sel = window.getSelection()?.toString().trim() ?? "";
    if (sel) return;

    if (
      readingMode === "page" &&
      book.format !== "PDF" &&
      paginatedViewportRef.current
    ) {
      const rect = paginatedViewportRef.current.getBoundingClientRect();
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (inside) {
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
        if (relX <= 0.28) {
          goToPrevPage();
          return;
        }
        if (relX >= 0.72) {
          goToNextPage();
          return;
        }
      }
    }
    toggleMobileNav();
  }

  function renderChapterNavBar(position: "top" | "bottom") {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-2 sm:gap-3 ${themeCfg.border} ${
          position === "top"
            ? "border-b pb-3 mb-4 sm:pb-4 sm:mb-6"
            : "border-t pt-4 mt-6 sm:pt-6 sm:mt-10"
        }`}
      >
        <button
          type="button"
          disabled={currentChapterIndex <= 0}
          onClick={() => jumpToChapter(currentChapterIndex - 1)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-3.5 sm:py-2 ${themeCfg.idleBtn}`}
        >
          <ChevronLeft className="h-4 w-4" />
          <span>上一章</span>
        </button>

        <span className={`text-xs font-medium ${themeCfg.muted}`}>
          第 {currentChapterIndex + 1} / {totalChapters} 章
          {currentChapterMeta?.title ? ` · ${currentChapterMeta.title}` : ""}
        </span>

        <button
          type="button"
          disabled={currentChapterIndex >= totalChapters - 1}
          onClick={() => jumpToChapter(currentChapterIndex + 1)}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-3.5 sm:py-2 ${themeCfg.idleBtn}`}
        >
          <span>下一章</span>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={`ebook-reader-viewport flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden ${themeCfg.pageBg}`}
    >
      {/* Top Reader Bar */}
      <header
        className={`z-30 flex flex-wrap items-center justify-between gap-1.5 border-b px-2 py-1.5 sm:gap-2 sm:px-4 sm:py-2.5 ${themeCfg.barBg} ${themeCfg.border}`}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href={`/books/${book.publicId}`}
            className={`hidden shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium transition-colors sm:inline-flex sm:px-2.5 ${themeCfg.idleBtn}`}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="sr-only sm:not-sr-only">返回详情</span>
          </Link>

          <span className="hidden rounded bg-indigo-600/15 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 sm:inline dark:bg-indigo-400/20 dark:text-indigo-300">
            {book.format}
          </span>

          <h1 className="truncate font-serif text-sm font-bold sm:text-base">
            {book.title}
          </h1>
        </div>

        {/* Controls — single scrollable row on mobile, wrapped on sm+.
            `relative` makes this box the containing block for sr-only
            (absolute) labels so overflow-x actually clips them. */}
        <div className="relative flex flex-nowrap items-center gap-1 overflow-x-auto [&>*]:shrink-0 sm:flex-wrap sm:gap-1.5 sm:overflow-x-visible">
          <button
            type="button"
            onClick={() => {
              setTocOpen((v) => !v);
              setNotesOpen(false);
            }}
            className={`hidden items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors sm:inline-flex ${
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

              {/* Reading Mode Switcher (Scroll / Page-Turn) */}
              <div
                role="group"
                aria-label="阅读模式切换"
                className="inline-flex items-center gap-0.5 rounded-lg border border-current/10 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={readingMode === "scroll"}
                  onClick={() => changeReadingMode("scroll")}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    readingMode === "scroll" ? themeCfg.activeBtn : themeCfg.idleBtn
                  }`}
                >
                  滚动
                </button>
                <button
                  type="button"
                  aria-pressed={readingMode === "page"}
                  onClick={() => changeReadingMode("page")}
                  className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                    readingMode === "page" ? themeCfg.activeBtn : themeCfg.idleBtn
                  }`}
                >
                  翻页
                </button>
              </div>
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

          {/* Share Book Button */}
          <button
            type="button"
            onClick={() => {
              setShareOpen(true);
              setTocOpen(false);
              setNotesOpen(false);
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
          >
            <Share2 className="h-3.5 w-3.5" />
            <span className="sr-only sm:not-sr-only">分享</span>
          </button>

          {/* Quick Bookmark / Note / Drawer (Authenticated Users Only) */}
          {isAuthenticated && (
            <>
              <button
                type="button"
                disabled={busyNote}
                onClick={handleQuickAddBookmark}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
              >
                <Bookmark className="h-3.5 w-3.5" />
                <span className="sr-only sm:not-sr-only">添加书签</span>
              </button>

              <button
                type="button"
                onClick={openNewNoteComposer}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="sr-only sm:not-sr-only">新增笔记</span>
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
                <span className="sr-only sm:not-sr-only">
                  书签与笔记 ({notes.length})
                </span>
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
            </>
          )}
        </div>
      </header>

      {/* Optional Toast */}
      {toast && (
        <div className="pointer-events-none fixed right-5 top-20 z-50 rounded-full bg-slate-900 px-4 py-1.5 text-xs font-medium text-white shadow-lg sm:top-16">
          {toast}
        </div>
      )}

      {/* Mobile quick-nav popup — tap reading area center to toggle, auto-hides */}
      {mobileNavOpen && (
        <div
          className={`fixed bottom-5 left-1/2 z-10 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 shadow-xl backdrop-blur sm:hidden ${themeCfg.barBg} ${themeCfg.border}`}
        >
          <div className="flex items-center gap-1.5">
            <Link
              href={`/books/${book.publicId}`}
              onClick={hideMobileNav}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium ${themeCfg.idleBtn}`}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>返回</span>
            </Link>
            <button
              type="button"
              onClick={() => {
                setTocOpen(true);
                setNotesOpen(false);
                hideMobileNav();
              }}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium ${themeCfg.idleBtn}`}
            >
              <List className="h-3.5 w-3.5" />
              <span>目录</span>
            </button>
          </div>

          {readingMode === "page" && book.format !== "PDF" && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!canPrevPage}
                onClick={() => {
                  goToPrevPage();
                  armMobileNavTimer();
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${themeCfg.idleBtn}`}
              >
                <ChevronLeft className="h-4 w-4" />
                <span>上一页</span>
              </button>
              <button
                type="button"
                disabled={!canNextPage}
                onClick={() => {
                  goToNextPage();
                  armMobileNavTimer();
                }}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${themeCfg.idleBtn}`}
              >
                <span>下一页</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main Reader Workspace */}
      <div
        className="relative flex min-h-0 flex-1 overflow-hidden"
        onClick={handleWorkspaceTap}
      >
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

              {book.format !== "PDF" && content.toc.length > 40 && (
                <div className={`border-b px-3 py-2 ${themeCfg.border}`}>
                  <input
                    type="text"
                    value={tocSearch}
                    onChange={(e) => setTocSearch(e.target.value)}
                    placeholder="搜索章节名或序号..."
                    aria-label="搜索目录章节"
                    className={`w-full rounded-lg border px-2.5 py-1.5 text-xs focus:border-indigo-500 focus:outline-none ${themeCfg.border} ${themeCfg.pageBg}`}
                  />
                </div>
              )}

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
                ) : filteredToc.length === 0 ? (
                  <p className={`p-3 text-xs ${themeCfg.muted}`}>
                    没有匹配的章节
                  </p>
                ) : (
                  filteredToc.map((item) => {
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
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {book.format === "PDF" ? (
            <PdfCanvasReader
              fileUrl={fileUrl}
              initialPage={currentPdfPage}
              fallbackTotalPages={totalPdfPages}
              jumpTarget={pdfJumpTarget}
              onPageChange={handlePdfPageChange}
            />
          ) : readingMode === "page" ? (
            <div className="flex min-h-0 flex-1 flex-col sm:px-8 sm:py-6">
              <article
                data-testid="paginated-reader-article"
                className={`mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col overflow-hidden p-3.5 sm:rounded-2xl sm:p-10 ${themeCfg.proseSurface}`}
              >
                {/* Compact Page Header */}
                <div
                  className={`mb-4 flex shrink-0 items-center justify-between gap-3 border-b pb-3 text-xs ${themeCfg.border} ${themeCfg.muted}`}
                >
                  <span className="truncate font-medium">
                    {book.format === "MD"
                      ? book.title
                      : `第 ${currentChapterIndex + 1} / ${totalChapters} 章 · ${activeChapter?.title ?? ""}`}
                  </span>
                  <span
                    data-testid="paginated-page-indicator"
                    className="shrink-0 font-semibold"
                  >
                    第 {chapterPageIndex + 1} / {pageMetrics.totalPages} 页
                  </span>
                </div>

                {/* Fixed-height Multi-column Pagination Viewport */}
                <div
                  ref={paginatedViewportRef}
                  className="relative min-h-0 flex-1 overflow-hidden select-text"
                >
                  {loadingChapter ? (
                    <div
                      role="status"
                      className={`flex h-full items-center justify-center text-sm ${themeCfg.muted}`}
                    >
                      正在加载第 {currentChapterIndex + 1} 节内容...
                    </div>
                  ) : chapterLoadError ? (
                    <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                      <p className="text-sm text-rose-600">{chapterLoadError}</p>
                      <button
                        type="button"
                        onClick={() => jumpToChapter(currentChapterIndex)}
                        className={`rounded-lg px-4 py-2 text-xs font-medium ${themeCfg.activeBtn}`}
                      >
                        重试加载
                      </button>
                    </div>
                  ) : (
                    <div
                      ref={paginatedContentRef}
                      className="ebook-prose ebook-paginate-prose font-serif transition-transform duration-200 ease-out"
                      style={{
                        width: `${pageMetrics.pageWidth}px`,
                        height: `${pageMetrics.pageHeight}px`,
                        columnWidth: `${pageMetrics.pageWidth}px`,
                        columnGap: `${pageMetrics.pageGap}px`,
                        transform: `translateX(-${
                          chapterPageIndex *
                          (pageMetrics.pageWidth + pageMetrics.pageGap)
                        }px)`,
                        fontSize: `${fontSize}px`,
                        lineHeight,
                      }}
                      dangerouslySetInnerHTML={{
                        __html:
                          displayedHtml ||
                          "<p>此电子书暂无正文内容。</p>",
                      }}
                    />
                  )}
                </div>

                {/* Fixed Page-Turn Footer Bar (desktop/tablet only; mobile uses center-tap popup) */}
                <div
                  className={`mt-4 hidden shrink-0 items-center justify-between gap-3 border-t pt-3 sm:flex ${themeCfg.border}`}
                >
                  <button
                    type="button"
                    disabled={!canPrevPage}
                    onClick={goToPrevPage}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${themeCfg.idleBtn}`}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>上一页</span>
                  </button>

                  <span className={`hidden text-xs sm:inline ${themeCfg.muted}`}>
                    支持键盘 ← / → 或点击左右边缘翻页
                  </span>

                  <button
                    type="button"
                    disabled={!canNextPage}
                    onClick={goToNextPage}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${themeCfg.idleBtn}`}
                  >
                    <span>下一页</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </article>
            </div>
          ) : (
            <div
              ref={scrollContainerRef}
              onScroll={handleContentScroll}
              className="h-full min-h-0 overflow-y-auto overscroll-contain sm:px-8 sm:py-6"
            >
              <article
                className={`mx-auto max-w-3xl px-4 py-5 sm:rounded-2xl sm:px-12 sm:py-10 ${themeCfg.proseSurface}`}
              >
                {book.format === "MD" ? (
                  <div
                    ref={proseRef}
                    className="ebook-prose font-serif"
                    style={{ fontSize: `${fontSize}px`, lineHeight }}
                    dangerouslySetInnerHTML={{
                      __html:
                        displayedHtml ||
                        "<p>此 Markdown 文档暂无正文内容。</p>",
                    }}
                  />
                ) : (
                  <>
                    {renderChapterNavBar("top")}
                    {loadingChapter ? (
                      <div
                        role="status"
                        className={`flex items-center justify-center py-20 text-sm ${themeCfg.muted}`}
                      >
                        正在加载第 {currentChapterIndex + 1} 节内容...
                      </div>
                    ) : chapterLoadError ? (
                      <div className="space-y-3 py-16 text-center">
                        <p className="text-sm text-rose-600">{chapterLoadError}</p>
                        <button
                          type="button"
                          onClick={() => jumpToChapter(currentChapterIndex)}
                          className={`rounded-lg px-4 py-2 text-xs font-medium ${themeCfg.activeBtn}`}
                        >
                          重试加载
                        </button>
                      </div>
                    ) : activeChapter ? (
                      <>
                        {!chapterHasHeading && (
                          <h2 className="mb-6 text-center font-serif text-2xl font-bold">
                            {activeChapter.title}
                          </h2>
                        )}
                        <div
                          className="ebook-prose font-serif"
                          style={{ fontSize: `${fontSize}px`, lineHeight }}
                          dangerouslySetInnerHTML={{
                            __html: displayedHtml,
                          }}
                        />
                        {hasMoreBlocks && chapterBlocks && (
                          <div className="mt-8 flex flex-col items-center gap-2">
                            <button
                              type="button"
                              onClick={loadMoreBlocks}
                              className={`rounded-lg px-4 py-2 text-xs font-medium transition-colors ${themeCfg.idleBtn}`}
                            >
                              展开后续段落（已显示 {visibleBlockCount} /{" "}
                              {chapterBlocks.length} 段）
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <p className={`py-12 text-center text-sm ${themeCfg.muted}`}>
                        暂无正文内容
                      </p>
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
      {shareOpen && (
        <BookShareModal book={book} onClose={() => setShareOpen(false)} />
      )}
    </div>
  );
}
