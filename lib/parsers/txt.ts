import type {
  EbookChapter,
  ParsedEbookContent,
  ParsedEbookMetadata,
} from "../types";

const CHAPTER_HEADING_REGEX =
  /^\s*(?:第[一二三四五六七八九十百千万零〇0-9]+[章回节卷部集篇].*|Chapter\s+\d+.*)$/i;
const MAX_HEADING_LINE_CHARS = 120;
export const MAX_TXT_CHUNK_CHARS = 20_000;

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

function formatSliceToHtml(slice: string): string {
  const trimmed = slice.trim();
  if (!trimmed) return "<p></p>";

  const lines = trimmed.split("\n");
  const paragraphs: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.length > 0) {
      paragraphs.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  return paragraphs.length > 0 ? paragraphs.join("\n") : "<p></p>";
}

export function parseTxtMetadataOnly(
  _buffer: Buffer,
  fallbackTitle?: string
): ParsedEbookMetadata {
  const title = fallbackTitle?.trim() || "未命名文档";
  return { title };
}

export interface TxtSectionSpan {
  id: string;
  title: string;
  index: number;
  startOffset: number;
  endOffset: number;
}

export interface TxtBookIndex {
  format: "TXT";
  title: string;
  totalChapters: number;
  totalChars: number;
  toc: { id: string; title: string; index: number }[];
  getChapter(index: number): EbookChapter;
}

function trimRange(text: string, start: number, end: number): [number, number] {
  let s = start;
  let e = end;
  while (s < e && text.charCodeAt(s) <= 32) s++;
  while (e > s && text.charCodeAt(e - 1) <= 32) e--;
  return [s, e];
}

function splitLargeSpan(
  text: string,
  start: number,
  end: number,
  maxChars: number
): Array<[number, number]> {
  const parts: Array<[number, number]> = [];
  let cur = start;
  while (cur < end) {
    if (end - cur <= maxChars) {
      const [ts, te] = trimRange(text, cur, end);
      if (ts < te) parts.push([ts, te]);
      break;
    }

    const hardEnd = cur + maxChars;
    const softFloor = cur + Math.floor(maxChars * 0.7);
    let splitAt = -1;

    // Prefer splitting at a newline boundary so paragraphs stay intact
    for (let p = hardEnd; p >= softFloor; p--) {
      if (text.charCodeAt(p) === 10) {
        splitAt = p;
        break;
      }
    }

    // Fallback: split at sentence-ending punctuation in the tail window
    if (splitAt === -1) {
      const punctFloor = cur + Math.floor(maxChars * 0.82);
      for (let p = hardEnd - 1; p >= punctFloor; p--) {
        const code = text.charCodeAt(p);
        if (
          code === 0x3002 || // 。
          code === 0xff01 || // ！
          code === 0xff1f || // ？
          code === 0x0021 || // !
          code === 0x003f || // ?
          code === 0x002e    // .
        ) {
          splitAt = p + 1;
          break;
        }
      }
    }

    if (splitAt === -1 || splitAt <= cur) {
      splitAt = hardEnd;
    }

    const [ts, te] = trimRange(text, cur, splitAt);
    if (ts < te) parts.push([ts, te]);
    cur = splitAt;
    while (cur < end && text.charCodeAt(cur) === 10) cur++;
  }
  return parts;
}

interface RawHeadingSpan {
  title: string;
  startOffset: number;
  isHeadingChapter: boolean;
}

export function buildTxtBookIndex(
  buffer: Buffer,
  fallbackTitle?: string
): TxtBookIndex {
  const decoded = buffer
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const resolvedFallback = fallbackTitle?.trim() || "全文";
  const headingSpans: RawHeadingSpan[] = [];
  let sawAnyHeading = false;

  let lineStart = 0;
  while (lineStart <= decoded.length) {
    const nlIdx = decoded.indexOf("\n", lineStart);
    const lineEnd = nlIdx === -1 ? decoded.length : nlIdx;
    if (lineEnd - lineStart <= MAX_HEADING_LINE_CHARS) {
      const line = decoded.slice(lineStart, lineEnd);
      if (CHAPTER_HEADING_REGEX.test(line)) {
        sawAnyHeading = true;
        headingSpans.push({
          title: line.trim(),
          startOffset: lineStart,
          isHeadingChapter: true,
        });
      }
    }
    if (nlIdx === -1) break;
    lineStart = nlIdx + 1;
  }

  const sections: TxtSectionSpan[] = [];

  const appendSpan = (
    rawStart: number,
    rawEnd: number,
    baseTitle: string,
    isHeadingChapter: boolean,
    isUnchapteredRoot = false
  ) => {
    const [s, e] = trimRange(decoded, rawStart, rawEnd);
    if (s >= e) {
      if (isHeadingChapter) {
        const idx = sections.length;
        sections.push({
          id: `txt-ch-${idx}`,
          title: baseTitle,
          index: idx,
          startOffset: s,
          endOffset: e,
        });
      }
      return;
    }

    if (e - s <= MAX_TXT_CHUNK_CHARS) {
      const idx = sections.length;
      sections.push({
        id: `txt-ch-${idx}`,
        title: baseTitle,
        index: idx,
        startOffset: s,
        endOffset: e,
      });
      return;
    }

    const chunks = splitLargeSpan(decoded, s, e, MAX_TXT_CHUNK_CHARS);
    for (let i = 0; i < chunks.length; i++) {
      const [cs, ce] = chunks[i];
      const idx = sections.length;
      const partTitle = isUnchapteredRoot
        ? `第 ${i + 1} 节 / 共 ${chunks.length} 节`
        : `${baseTitle}（${i + 1}/${chunks.length}）`;
      sections.push({
        id: `txt-ch-${idx}`,
        title: partTitle,
        index: idx,
        startOffset: cs,
        endOffset: ce,
      });
    }
  };

  if (!sawAnyHeading) {
    appendSpan(0, decoded.length, resolvedFallback, false, true);
  } else {
    // Optional preamble before the first chapter heading
    if (headingSpans[0].startOffset > 0) {
      appendSpan(
        0,
        headingSpans[0].startOffset,
        "序言 / 开篇",
        false,
        false
      );
    }

    for (let i = 0; i < headingSpans.length; i++) {
      const current = headingSpans[i];
      const nextStart =
        i + 1 < headingSpans.length
          ? headingSpans[i + 1].startOffset
          : decoded.length;
      // Advance past the heading line itself
      const headingNl = decoded.indexOf("\n", current.startOffset);
      const bodyStart =
        headingNl !== -1 && headingNl < nextStart
          ? headingNl + 1
          : nextStart;
      appendSpan(bodyStart, nextStart, current.title, true, false);
    }
  }

  if (sections.length === 0) {
    sections.push({
      id: "txt-ch-0",
      title: resolvedFallback,
      index: 0,
      startOffset: 0,
      endOffset: 0,
    });
  }

  const toc = sections.map((sec) => ({
    id: sec.id,
    title: sec.title,
    index: sec.index,
  }));

  return {
    format: "TXT",
    title: fallbackTitle?.trim() || "未命名文档",
    totalChapters: sections.length,
    totalChars: decoded.length,
    toc,
    getChapter(index: number): EbookChapter {
      const clamped = Math.min(sections.length - 1, Math.max(0, index));
      const sec = sections[clamped];
      const slice =
        sec.endOffset > sec.startOffset
          ? decoded.slice(sec.startOffset, sec.endOffset)
          : "";
      return {
        index: sec.index,
        id: sec.id,
        title: sec.title,
        html: formatSliceToHtml(slice),
      };
    },
  };
}

export function parseTxtBuffer(
  buffer: Buffer,
  fallbackTitle?: string
): ParsedEbookContent {
  const index = buildTxtBookIndex(buffer, fallbackTitle);
  const chapters: EbookChapter[] = [];
  for (let i = 0; i < index.totalChapters; i++) {
    chapters.push(index.getChapter(i));
  }

  return {
    format: "TXT",
    title: index.title,
    author: "未知作者",
    chapters,
    toc: index.toc,
  };
}
