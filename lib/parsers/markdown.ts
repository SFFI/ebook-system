import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import type { Document, Element, Node } from "@xmldom/xmldom";
import { marked } from "marked";
import type { ParsedEbookContent } from "../types";

interface HeadingEntry {
  level: 1 | 2;
  title: string;
  id: string;
  index: number;
}

const ALLOWED_MD_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "br",
  "hr",
  "strong",
  "b",
  "em",
  "i",
  "del",
  "s",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "a",
  "img",
]);

const ALLOWED_ALIGN_VALUES = new Set(["left", "right", "center", "justify"]);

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

function normalizeEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function isSafeHref(rawHref: string): boolean {
  const collapsed = normalizeEntities(rawHref)
    .replace(/[\u0000-\u001f\u007f\s]+/g, "")
    .toLowerCase();
  if (!collapsed) return false;
  if (collapsed.startsWith("#")) return true;
  if (collapsed.startsWith("http://") || collapsed.startsWith("https://")) {
    return true;
  }
  if (collapsed.startsWith("mailto:")) return true;
  return false;
}

function isSafeImgSrc(rawSrc: string): boolean {
  const collapsed = normalizeEntities(rawSrc)
    .replace(/[\u0000-\u001f\u007f\s]+/g, "")
    .toLowerCase();
  if (!collapsed) return false;
  if (collapsed.startsWith("http://") || collapsed.startsWith("https://")) {
    return true;
  }
  if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(collapsed)) {
    return true;
  }
  return false;
}

function sanitizeElementTree(node: Node): void {
  const children = Array.from(node.childNodes);

  for (const child of children) {
    if (child.nodeType === 1) {
      const el = child as Element;
      const tag = el.tagName.toLowerCase();

      if (!ALLOWED_MD_TAGS.has(tag)) {
        // Strip dangerous/disallowed elements completely (including script/style/iframe/object/embed/svg)
        node.removeChild(child);
        continue;
      }

      // Sanitize attributes strictly by tag allowlist
      const attrNames: string[] = [];
      for (let i = 0; i < el.attributes.length; i++) {
        attrNames.push(el.attributes[i].name);
      }
      for (const attr of attrNames) {
        const lower = attr.toLowerCase();
        const val = el.getAttribute(attr) ?? "";

        if (lower === "title" || lower === "alt") {
          continue;
        }
        if (lower === "id" && /^(md-heading-\d+|[a-zA-Z0-9_-]{1,80})$/.test(val)) {
          continue;
        }
        if ((lower === "colspan" || lower === "rowspan") && /^\d{1,3}$/.test(val.trim())) {
          continue;
        }
        if (lower === "align" && ALLOWED_ALIGN_VALUES.has(val.trim().toLowerCase())) {
          continue;
        }
        if (tag === "a" && lower === "href") {
          if (isSafeHref(val)) {
            el.setAttribute("rel", "noopener noreferrer");
            continue;
          }
          el.removeAttribute(attr);
          continue;
        }
        if (tag === "img" && lower === "src") {
          if (isSafeImgSrc(val)) {
            continue;
          }
          node.removeChild(child);
          continue;
        }
        if (tag === "img" && (lower === "width" || lower === "height") && /^\d{1,4}$/.test(val.trim())) {
          continue;
        }
        el.removeAttribute(attr);
      }

      if (tag === "img" && !el.getAttribute("src")) {
        node.removeChild(child);
        continue;
      }

      sanitizeElementTree(el);
    } else if (child.nodeType === 8) {
      // Strip comments
      node.removeChild(child);
    }
  }
}

function sanitizeRenderedMarkdownHtml(html: string): string {
  // Normalize HTML void tags emitted by `marked` so xmldom text/xml parses them cleanly
  const xmlCompatible = html.replace(
    /<(br|hr|img)(\s[^>]*?)?\s*\/?>/gi,
    (_match, tag: string, attrs = "") => `<${tag}${attrs} />`
  );
  const wrapped = `<div id="md-root">${xmlCompatible}</div>`;
  let doc: Document;
  try {
    const parser = new DOMParser({
      onError: () => {
        // ignore parser warnings
      },
    });
    doc = parser.parseFromString(wrapped, "text/xml");
  } catch {
    return "";
  }

  const root = doc.getElementById("md-root");
  if (!root) return "";

  sanitizeElementTree(root);
  const serializer = new XMLSerializer();
  let out = "";
  for (let i = 0; i < root.childNodes.length; i++) {
    out += serializer.serializeToString(root.childNodes[i]);
  }
  // Convert XML self-closing void tags to clean HTML void tags
  return out.replace(/\s*\/>/g, ">");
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

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function injectHeadingIds(html: string, headings: HeadingEntry[]): string {
  if (headings.length === 0) return html;

  let cursor = 0;
  return html.replace(
    /<h([12])([^>]*)>([\s\S]*?)<\/h\1>/gi,
    (match, levelStr, attrs, inner) => {
      const level = Number(levelStr) as 1 | 2;
      const plainInner = decodeBasicEntities(
        inner.replace(/<[^>]+>/g, "")
      ).trim();

      let matched: HeadingEntry | undefined;
      for (let i = cursor; i < headings.length; i++) {
        const candidate = headings[i];
        if (
          candidate.level === level &&
          (candidate.title === plainInner || !plainInner)
        ) {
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
    }
  );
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
  const title = firstH1 || fallbackTitle?.trim() || "未命名文档";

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
