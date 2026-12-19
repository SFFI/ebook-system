import type { EbookChapter, ParsedEbookContent } from "../types";

const CHAPTER_HEADING_REGEX =
  /^\s*(?:第[一二三四五六七八九十百千万零〇0-9]+[章回节卷部集篇].*|Chapter\s+\d+.*)$/i;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatParagraphsToHtml(chapterText: string): string {
  const normalized = chapterText.replace(/\r\n/g, "\n").trim();
  if (!normalized) return "<p></p>";

  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .flatMap((block) => {
      const lines = block
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (lines.length === 0) return [];
      return lines.map((line) => `<p>${escapeHtml(line)}</p>`);
    });

  return paragraphs.length > 0 ? paragraphs.join("\n") : "<p></p>";
}

interface RawChapter {
  title: string;
  lines: string[];
  isHeadingChapter: boolean;
}

export function parseTxtBuffer(buffer: Buffer, fallbackTitle?: string): ParsedEbookContent {
  const decoded = buffer
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const lines = decoded.split("\n");
  const rawChapters: RawChapter[] = [];
  let current: RawChapter | null = null;
  let sawAnyHeading = false;

  for (const line of lines) {
    if (CHAPTER_HEADING_REGEX.test(line)) {
      sawAnyHeading = true;
      const headingTitle = line.trim();
      if (!current && rawChapters.length === 0) {
        // No preamble
      }
      current = {
        title: headingTitle,
        lines: [],
        isHeadingChapter: true,
      };
      rawChapters.push(current);
      continue;
    }

    if (!current) {
      current = {
        title: "序言 / 开篇",
        lines: [],
        isHeadingChapter: false,
      };
      rawChapters.push(current);
    }
    current.lines.push(line);
  }

  const chapters: EbookChapter[] = [];
  const toc: { id: string; title: string; index: number }[] = [];

  if (!sawAnyHeading) {
    const fullText = decoded.trim();
    const title = fallbackTitle?.trim() || "全文";
    const chapterId = "txt-ch-0";
    chapters.push({
      index: 0,
      id: chapterId,
      title,
      html: formatParagraphsToHtml(fullText),
      text: fullText,
    });
    toc.push({ id: chapterId, title, index: 0 });
  } else {
    for (const raw of rawChapters) {
      const bodyText = raw.lines.join("\n").trim();
      if (!raw.isHeadingChapter && !bodyText) {
        continue;
      }
      const index = chapters.length;
      const chapterId = `txt-ch-${index}`;
      chapters.push({
        index,
        id: chapterId,
        title: raw.title,
        html: formatParagraphsToHtml(bodyText),
        text: bodyText,
      });
      toc.push({ id: chapterId, title: raw.title, index });
    }

    if (chapters.length === 0) {
      const fullText = decoded.trim();
      const title = fallbackTitle?.trim() || "全文";
      const chapterId = "txt-ch-0";
      chapters.push({
        index: 0,
        id: chapterId,
        title,
        html: formatParagraphsToHtml(fullText),
        text: fullText,
      });
      toc.push({ id: chapterId, title, index: 0 });
    }
  }

  return {
    format: "TXT",
    title: fallbackTitle?.trim() || "未命名文档",
    author: "未知作者",
    chapters,
    toc,
  };
}
