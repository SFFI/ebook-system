import { marked } from "marked";
import type { ParsedEbookContent } from "../types";

interface HeadingEntry {
  level: 1 | 2;
  title: string;
  id: string;
  index: number;
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_~]/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function extractHeadings(markdown: string): HeadingEntry[] {
  const lines = markdown.split("\n");
  const headings: HeadingEntry[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false;
      }
      continue;
    }

    if (inFence) continue;

    const headingMatch = line.match(/^(#{1,2})\s+(.+?)\s*#*\s*$/);
    if (!headingMatch) continue;

    const level = headingMatch[1].length as 1 | 2;
    const title = stripInlineMarkdown(headingMatch[2]);
    if (!title) continue;

    const index = headings.length;
    headings.push({
      level,
      title,
      id: `md-heading-${index}`,
      index,
    });
  }

  return headings;
}

function sanitizeRenderedMarkdownHtml(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
}

function injectHeadingIds(html: string, headings: HeadingEntry[]): string {
  if (headings.length === 0) return html;

  let cursor = 0;
  return html.replace(/<h([12])([^>]*)>([\s\S]*?)<\/h\1>/gi, (match, levelStr, attrs, inner) => {
    const level = Number(levelStr) as 1 | 2;
    const plainInner = decodeBasicEntities(inner.replace(/<[^>]+>/g, "")).trim();

    let matched: HeadingEntry | undefined;
    for (let i = cursor; i < headings.length; i++) {
      const candidate = headings[i];
      if (candidate.level === level && (candidate.title === plainInner || !plainInner)) {
        matched = candidate;
        cursor = i + 1;
        break;
      }
    }

    if (!matched) {
      for (let i = cursor; i < headings.length; i++) {
        if (headings[i].level === level) {
          matched = headings[i];
          cursor = i + 1;
          break;
        }
      }
    }

    if (!matched) return match;

    const cleanAttrs = attrs.replace(/\sid\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
    return `<h${level}${cleanAttrs} id="${matched.id}">${inner}</h${level}>`;
  });
}

export async function parseMarkdownBuffer(
  buffer: Buffer,
  fallbackTitle?: string
): Promise<ParsedEbookContent> {
  const rawMarkdown = buffer
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const headings = extractHeadings(rawMarkdown);
  const parsedHtml = await marked.parse(rawMarkdown, { gfm: true, breaks: false });
  const sanitizedHtml = sanitizeRenderedMarkdownHtml(parsedHtml);
  const htmlWithIds = injectHeadingIds(sanitizedHtml, headings);

  const firstH1 = headings.find((h) => h.level === 1)?.title;
  const title = fallbackTitle?.trim() || firstH1 || "未命名文档";

  return {
    format: "MD",
    title,
    author: "未知作者",
    chapters: [
      {
        index: 0,
        id: "md-all",
        title,
        html: htmlWithIds,
        text: rawMarkdown,
      },
    ],
    toc: headings.map((h) => ({
      id: h.id,
      title: h.title,
      index: h.index,
    })),
    rawMarkdown,
  };
}
