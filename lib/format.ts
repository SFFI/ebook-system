import type {
  BookFormat,
  BookReadStatus,
  BookVisibility,
  NoteColor,
  NoteType,
  ShelfStatus,
} from "./types";

export const FORMAT_LABELS: Record<BookFormat, string> = {
  EPUB: "EPUB",
  TXT: "TXT",
  PDF: "PDF",
  MD: "MD",
  MOBI: "MOBI",
  AZW3: "AZW3",
};

export const READ_STATUS_LABELS: Record<BookReadStatus, string> = {
  UNREAD: "未读",
  READING: "在读",
  READ: "已读",
  SHELVED: "搁置",
};

export const READ_STATUS_STYLES: Record<BookReadStatus, string> = {
  UNREAD: "bg-slate-100 text-slate-700 border-slate-200",
  READING: "bg-sky-50 text-sky-700 border-sky-200",
  READ: "bg-emerald-50 text-emerald-700 border-emerald-200",
  SHELVED: "bg-amber-50 text-amber-700 border-amber-200",
};

export const VISIBILITY_LABELS: Record<BookVisibility, string> = {
  PUBLIC: "公开可见",
  RESTRICTED: "指定用户",
  PRIVATE: "仅管理员",
};

export const VISIBILITY_STYLES: Record<BookVisibility, string> = {
  PUBLIC: "bg-emerald-50 text-emerald-700 border-emerald-200",
  RESTRICTED: "bg-indigo-50 text-indigo-700 border-indigo-200",
  PRIVATE: "bg-rose-50 text-rose-700 border-rose-200",
};

export const SHELF_STATUS_LABELS: Record<ShelfStatus, string> = {
  WANT_TO_READ: "想读",
  READING: "在读",
  FINISHED: "已读",
  DROPPED: "搁置",
};

export const SHELF_STATUS_STYLES: Record<ShelfStatus, string> = {
  WANT_TO_READ: "bg-slate-100 text-slate-700 border-slate-200",
  READING: "bg-sky-50 text-sky-700 border-sky-200",
  FINISHED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  DROPPED: "bg-amber-50 text-amber-700 border-amber-200",
};

export const NOTE_TYPE_LABELS: Record<NoteType, string> = {
  BOOKMARK: "书签",
  HIGHLIGHT: "划线",
  NOTE: "笔记",
};

export const NOTE_COLOR_STYLES: Record<NoteColor, { bg: string; border: string; dot: string }> = {
  YELLOW: { bg: "bg-amber-50", border: "border-amber-300", dot: "bg-amber-400" },
  GREEN: { bg: "bg-emerald-50", border: "border-emerald-300", dot: "bg-emerald-400" },
  BLUE: { bg: "bg-sky-50", border: "border-sky-300", dot: "bg-sky-400" },
  PINK: { bg: "bg-rose-50", border: "border-rose-300", dot: "bg-rose-400" },
};

export const COVER_PALETTES = [
  "from-slate-800 via-indigo-900 to-slate-950",
  "from-rose-900 via-red-900 to-stone-950",
  "from-emerald-900 via-teal-900 to-slate-950",
  "from-amber-900 via-orange-900 to-stone-950",
  "from-blue-900 via-sky-900 to-slate-950",
  "from-violet-900 via-purple-900 to-slate-950",
];

export function getCoverGradient(seed: string | number): string {
  const text = String(seed);
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  return COVER_PALETTES[hash % COVER_PALETTES.length];
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  if (/^\d{4}-\d{2}-\d{2}/.test(dateStr)) {
    return dateStr.slice(0, 10);
  }
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toISOString().slice(0, 10);
}

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRating(rating: number | null | undefined): string {
  if (rating === null || rating === undefined) return "暂无评分";
  return rating.toFixed(1);
}
