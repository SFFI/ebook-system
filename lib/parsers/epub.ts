import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import type { Document, Element, Node } from "@xmldom/xmldom";
import type { EbookChapter, ParsedEbookContent, ParsedEbookMetadata } from "../types";

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
};

const COVER_EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const ALLOWED_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "div",
  "section",
  "article",
  "header",
  "footer",
  "main",
  "aside",
  "span",
  "br",
  "hr",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "figure",
  "figcaption",
  "img",
  "a",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "ins",
  "sub",
  "sup",
  "small",
  "mark",
  "cite",
  "q",
  "abbr",
  "ruby",
  "rt",
  "rp",
  "bdo",
  "bdi",
  "time",
  "kbd",
  "samp",
  "var",
]);

const DROP_TAGS = new Set([
  "script",
  "style",
  "link",
  "meta",
  "iframe",
  "object",
  "embed",
  "applet",
  "form",
  "input",
  "button",
  "textarea",
  "select",
  "option",
  "base",
  "noscript",
  "template",
  "canvas",
]);

const VOID_TAGS = new Set(["br", "hr", "img"]);
const MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024;

interface ManifestItem {
  id: string;
  href: string;
  resolvedPath: string;
  mediaType: string;
  properties: string[];
}

function createXmlParser(): DOMParser {
  return new DOMParser({
    xmlns: {
      dc: "http://purl.org/dc/elements/1.1/",
      dcterms: "http://purl.org/dc/terms/",
      opf: "http://www.idpf.org/2007/opf",
      epub: "http://www.idpf.org/2007/ops",
      xhtml: "http://www.w3.org/1999/xhtml",
      xml: "http://www.w3.org/XML/1998/namespace",
    },
    onError: (level, message) => {
      if (level === "fatalError") {
        throw new Error(`XML 解析失败: ${message}`);
      }
    },
  });
}

function getLocalTagName(node: Element): string {
  const local = node.localName || node.tagName || "";
  const colonIdx = local.indexOf(":");
  return (colonIdx >= 0 ? local.slice(colonIdx + 1) : local).toLowerCase();
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const nsList = root.getElementsByTagNameNS("*", target);
  const results: Element[] = [];
  const seen = new Set<Element>();

  for (let i = 0; i < nsList.length; i++) {
    const el = nsList.item(i);
    if (el && !seen.has(el)) {
      seen.add(el);
      results.push(el);
    }
  }

  const allList = root.getElementsByTagName("*");
  for (let i = 0; i < allList.length; i++) {
    const el = allList.item(i);
    if (el && !seen.has(el) && getLocalTagName(el) === target) {
      seen.add(el);
      results.push(el);
    }
  }

  return results;
}

function getDirectChildByLocalName(parent: Element, localName: string): Element | null {
  const target = localName.toLowerCase();
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (child.nodeType === 1 && getLocalTagName(child as Element) === target) {
      return child as Element;
    }
  }
  return null;
}

function getAttribute(el: Element, name: string): string | null {
  const direct = el.getAttribute(name);
  if (direct !== null) return direct;
  const attrs = el.attributes;
  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs.item(i);
    if (!attr) continue;
    const attrName = attr.name.toLowerCase();
    const colonIdx = attrName.indexOf(":");
    const localAttr = colonIdx >= 0 ? attrName.slice(colonIdx + 1) : attrName;
    if (attrName === name.toLowerCase() || localAttr === name.toLowerCase()) {
      return attr.value;
    }
  }
  return null;
}

function normalizeZipPath(rawPath: string): string {
  const cleaned = rawPath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = cleaned.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join("/");
}

function resolveZipPath(baseDir: string, relativeHref: string): string {
  const withoutHashOrQuery = relativeHref.split("#")[0].split("?")[0].trim();
  let decoded = withoutHashOrQuery;
  try {
    decoded = decodeURIComponent(withoutHashOrQuery);
  } catch {
    // keep raw href if malformed percent encoding
  }
  if (decoded.startsWith("/")) {
    return normalizeZipPath(decoded);
  }
  const joined = baseDir ? `${baseDir}/${decoded}` : decoded;
  return normalizeZipPath(joined);
}

function getDirname(zipPath: string): string {
  const idx = zipPath.lastIndexOf("/");
  return idx >= 0 ? zipPath.slice(0, idx) : "";
}

function createZipLookup(zip: JSZip): Map<string, JSZip.JSZipObject> {
  const map = new Map<string, JSZip.JSZipObject>();
  const lowerMap = new Map<string, JSZip.JSZipObject>();
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const normalized = normalizeZipPath(name);
    map.set(normalized, entry);
    lowerMap.set(normalized.toLowerCase(), entry);
  }
  const lookup = new Map<string, JSZip.JSZipObject>(map);
  for (const [lowerKey, entry] of lowerMap.entries()) {
    if (!lookup.has(lowerKey)) {
      lookup.set(lowerKey, entry);
    }
  }
  return lookup;
}

function findZipEntry(
  lookup: Map<string, JSZip.JSZipObject>,
  targetPath: string
): JSZip.JSZipObject | null {
  const normalized = normalizeZipPath(targetPath);
  return lookup.get(normalized) ?? lookup.get(normalized.toLowerCase()) ?? null;
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function stripHtmlTags(raw: string): string {
  return normalizeWhitespace(
    raw
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
  );
}

function normalizePublishDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const isoMatch = trimmed.match(/^(\d{4}(?:-\d{2}(?:-\d{2})?)?)/);
  if (isoMatch) return isoMatch[1];
  return trimmed;
}

function extractIsbn(identifiers: Element[]): string | undefined {
  const candidates: string[] = [];
  for (const el of identifiers) {
    const scheme = (getAttribute(el, "scheme") || "").toUpperCase();
    const idAttr = (getAttribute(el, "id") || "").toLowerCase();
    const value = normalizeWhitespace(el.textContent || "");
    if (!value) continue;

    const stripped = value.replace(/^urn:isbn:/i, "").replace(/^isbn[:\s]*/i, "").trim();
    const digitsOnly = stripped.replace(/[-\s]/g, "");

    if (scheme === "ISBN" || idAttr.includes("isbn") || /^urn:isbn:/i.test(value)) {
      if (/^(?:\d{9}[\dXx]|\d{13})$/.test(digitsOnly)) {
        return stripped;
      }
    }

    if (/^(?:97[89][-\s]?)?\d{1,5}[-\s]?\d{1,7}[-\s]?\d{1,7}[-\s]?[\dXx]$/.test(stripped)) {
      candidates.push(stripped);
    }
  }

  return candidates[0];
}

function inferCoverExt(href: string, mediaType?: string): string {
  if (mediaType) {
    const normalizedMime = mediaType.toLowerCase().split(";")[0].trim();
    if (COVER_EXT_BY_MIME[normalizedMime]) {
      return COVER_EXT_BY_MIME[normalizedMime];
    }
  }
  const cleanHref = href.split("#")[0].split("?")[0];
  const extMatch = cleanHref.match(/\.([a-z0-9]+)$/i);
  if (extMatch) {
    const ext = extMatch[1].toLowerCase();
    if (ext === "jpeg") return "jpg";
    if (ext === "jpg" || ext === "png" || ext === "webp" || ext === "gif") {
      return ext;
    }
  }
  return "jpg";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeUrl(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const collapsed = trimmed.replace(/[\u0000-\u001f\u007f\s]+/g, "");
  const lower = collapsed.toLowerCase();

  if (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("#")
  ) {
    return trimmed;
  }

  return null;
}

function sanitizeImgSrc(rawSrc: string | null): string | null {
  if (!rawSrc) return null;
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  const collapsed = trimmed.replace(/[\u0000-\u001f\u007f\s]+/g, "");
  const lower = collapsed.toLowerCase();

  if (lower.startsWith("http://") || lower.startsWith("https://")) {
    return trimmed;
  }
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(collapsed)) {
    return collapsed;
  }
  return null;
}

async function resolveImageSrcForChapter(
  rawSrc: string | null,
  chapterDir: string,
  lookup: Map<string, JSZip.JSZipObject>
): Promise<string | null> {
  const safe = sanitizeImgSrc(rawSrc);
  if (safe) return safe;
  if (!rawSrc) return null;

  const trimmed = rawSrc.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return null;
  }

  const resolvedPath = resolveZipPath(chapterDir, trimmed);
  const entry = findZipEntry(lookup, resolvedPath);
  if (!entry) return null;

  const extMatch = resolvedPath.match(/\.([a-z0-9]+)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";
  const mime = IMAGE_MIME_BY_EXT[ext];
  if (!mime || mime === "image/svg+xml") return null;

  const bytes = await entry.async("nodebuffer");
  if (bytes.length === 0 || bytes.length > MAX_INLINE_IMAGE_BYTES) {
    return null;
  }
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

function serializeChildren(node: Node): string {
  let out = "";
  for (let i = 0; i < node.childNodes.length; i++) {
    out += serializeNode(node.childNodes[i]);
  }
  return out;
}

function serializeNode(node: Node): string {
  if (node.nodeType === 3 || node.nodeType === 4) {
    return escapeHtml(node.nodeValue || "");
  }

  if (node.nodeType !== 1) {
    return "";
  }

  const el = node as Element;
  const tag = getLocalTagName(el);

  if (DROP_TAGS.has(tag)) {
    return "";
  }

  if (tag === "svg") {
    const images = getElementsByLocalName(el, "image");
    if (images.length > 0) {
      const href = getAttribute(images[0], "href");
      const safeSrc = sanitizeImgSrc(href);
      if (safeSrc) {
        return `<img src="${escapeHtml(safeSrc)}" alt="" />`;
      }
    }
    return "";
  }

  const inner = serializeChildren(el);

  if (!ALLOWED_TAGS.has(tag)) {
    return inner;
  }

  const safeAttrs: string[] = [];

  const idAttr = el.getAttribute("id");
  if (idAttr && /^[a-zA-Z0-9_:-]+$/.test(idAttr)) {
    safeAttrs.push(`id="${escapeHtml(idAttr)}"`);
  }

  if (tag === "a") {
    const safeHref = sanitizeUrl(el.getAttribute("href"));
    if (safeHref) {
      safeAttrs.push(`href="${escapeHtml(safeHref)}"`);
    }
    const titleAttr = el.getAttribute("title");
    if (titleAttr) {
      safeAttrs.push(`title="${escapeHtml(titleAttr)}"`);
    }
  } else if (tag === "img") {
    const resolved = el.getAttribute("data-sanitized-src") ?? sanitizeImgSrc(el.getAttribute("src"));
    if (resolved) {
      safeAttrs.push(`src="${escapeHtml(resolved)}"`);
    }
    const alt = el.getAttribute("alt") || "";
    safeAttrs.push(`alt="${escapeHtml(alt)}"`);
    const titleAttr = el.getAttribute("title");
    if (titleAttr) {
      safeAttrs.push(`title="${escapeHtml(titleAttr)}"`);
    }
    if (!resolved) {
      return "";
    }
  } else if (tag === "th" || tag === "td") {
    const colspan = el.getAttribute("colspan");
    if (colspan && /^\d+$/.test(colspan)) {
      safeAttrs.push(`colspan="${colspan}"`);
    }
    const rowspan = el.getAttribute("rowspan");
    if (rowspan && /^\d+$/.test(rowspan)) {
      safeAttrs.push(`rowspan="${rowspan}"`);
    }
    const scope = el.getAttribute("scope");
    if (scope && /^(?:col|row|colgroup|rowgroup)$/i.test(scope)) {
      safeAttrs.push(`scope="${scope.toLowerCase()}"`);
    }
  } else if (tag === "ol") {
    const start = el.getAttribute("start");
    if (start && /^-?\d+$/.test(start)) {
      safeAttrs.push(`start="${start}"`);
    }
  } else if (tag === "time") {
    const datetime = el.getAttribute("datetime");
    if (datetime) {
      safeAttrs.push(`datetime="${escapeHtml(datetime)}"`);
    }
  }

  const attrStr = safeAttrs.length > 0 ? ` ${safeAttrs.join(" ")}` : "";
  if (VOID_TAGS.has(tag)) {
    return `<${tag}${attrStr} />`;
  }

  return `<${tag}${attrStr}>${inner}</${tag}>`;
}

function parseNavXhtmlToc(navDoc: Document, navPath: string): Map<string, string> {
  const tocMap = new Map<string, string>();
  const navDir = getDirname(navPath);
  const navs = getElementsByLocalName(navDoc, "nav");
  if (navs.length === 0) return tocMap;

  let tocNav = navs[0];
  for (const nav of navs) {
    const typeAttr = getAttribute(nav, "type") || "";
    if (typeAttr.toLowerCase().split(/\s+/).includes("toc")) {
      tocNav = nav;
      break;
    }
  }

  const anchors = getElementsByLocalName(tocNav, "a");
  for (const a of anchors) {
    const href = a.getAttribute("href");
    const title = normalizeWhitespace(a.textContent || "");
    if (!href || !title) continue;
    const resolved = resolveZipPath(navDir, href);
    if (resolved && !tocMap.has(resolved)) {
      tocMap.set(resolved, title);
    }
  }
  return tocMap;
}

function parseNcxToc(ncxDoc: Document, ncxPath: string): Map<string, string> {
  const tocMap = new Map<string, string>();
  const ncxDir = getDirname(ncxPath);
  const navPoints = getElementsByLocalName(ncxDoc, "navPoint");

  for (const point of navPoints) {
    const navLabel = getDirectChildByLocalName(point, "navLabel");
    const content = getDirectChildByLocalName(point, "content");
    const title = navLabel ? normalizeWhitespace(navLabel.textContent || "") : "";
    const src = content ? content.getAttribute("src") : null;
    if (!src || !title) continue;
    const resolved = resolveZipPath(ncxDir, src);
    if (resolved && !tocMap.has(resolved)) {
      tocMap.set(resolved, title);
    }
  }
  return tocMap;
}

export interface EpubMetadataPreview {
  metadata: ParsedEbookMetadata;
  hasEmbeddedCover: boolean;
}

function parseXmlText(parser: DOMParser, raw: string, contextLabel: string): Document {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/^\s+/, "");
  try {
    return parser.parseFromString(normalized, "application/xml");
  } catch (err) {
    throw new Error(`${contextLabel} 解析失败 (${String(err)})`);
  }
}

export async function parseEpubMetadataOnly(
  buffer: Buffer
): Promise<EpubMetadataPreview> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error("无法解析 EPUB 文件：压缩包已损坏或不是有效的 EPUB 格式");
  }

  const lookup = createZipLookup(zip);
  const parser = createXmlParser();

  const containerEntry = findZipEntry(lookup, "META-INF/container.xml");
  if (!containerEntry) {
    throw new Error("无效的 EPUB 文件：缺少 META-INF/container.xml");
  }

  const containerDoc = parseXmlText(
    parser,
    await containerEntry.async("text"),
    "无效的 EPUB 文件：META-INF/container.xml"
  );

  const rootfiles = getElementsByLocalName(containerDoc, "rootfile");
  let opfPath = "";
  for (const rf of rootfiles) {
    const fullPath = rf.getAttribute("full-path");
    if (fullPath && fullPath.trim()) {
      opfPath = normalizeZipPath(fullPath.trim());
      break;
    }
  }

  if (!opfPath) {
    throw new Error("无效的 EPUB 文件：container.xml 中未声明 OPF 路径");
  }

  const opfEntry = findZipEntry(lookup, opfPath);
  if (!opfEntry) {
    throw new Error(`无效的 EPUB 文件：找不到 OPF 描述文件 (${opfPath})`);
  }

  const opfDoc = parseXmlText(
    parser,
    await opfEntry.async("text"),
    "无效的 EPUB 文件：OPF 文件"
  );

  const opfDir = getDirname(opfPath);
  const metadataElements = getElementsByLocalName(opfDoc, "metadata");
  const metadataEl = metadataElements[0] ?? null;
  const parsedMetadata: ParsedEbookMetadata = {};

  if (metadataEl) {
    const titles = getElementsByLocalName(metadataEl, "title")
      .map((el) => normalizeWhitespace(el.textContent || ""))
      .filter(Boolean);
    if (titles.length > 0) parsedMetadata.title = titles[0];

    const creators = Array.from(
      new Set(
        getElementsByLocalName(metadataEl, "creator")
          .map((el) => normalizeWhitespace(el.textContent || ""))
          .filter(Boolean)
      )
    );
    if (creators.length > 0) parsedMetadata.author = creators.join("、");

    const descriptions = getElementsByLocalName(metadataEl, "description")
      .map((el) => stripHtmlTags(el.textContent || ""))
      .filter(Boolean);
    if (descriptions.length > 0) parsedMetadata.summary = descriptions[0];

    const publishers = getElementsByLocalName(metadataEl, "publisher")
      .map((el) => normalizeWhitespace(el.textContent || ""))
      .filter(Boolean);
    if (publishers.length > 0) parsedMetadata.publisher = publishers[0];

    const dateEls = getElementsByLocalName(metadataEl, "date");
    let rawDate: string | undefined;
    for (const el of dateEls) {
      const event = (getAttribute(el, "event") || "").toLowerCase();
      if (event === "publication") {
        rawDate = el.textContent || undefined;
        break;
      }
    }
    if (!rawDate && dateEls.length > 0) rawDate = dateEls[0].textContent || undefined;
    const normalizedDate = normalizePublishDate(rawDate);
    if (normalizedDate) parsedMetadata.publishDate = normalizedDate;

    const isbn = extractIsbn(getElementsByLocalName(metadataEl, "identifier"));
    if (isbn) parsedMetadata.isbn = isbn;
  }

  const manifestById = new Map<string, ManifestItem>();
  const manifestItems: ManifestItem[] = [];
  for (const itemEl of getElementsByLocalName(opfDoc, "item")) {
    const id = itemEl.getAttribute("id") || "";
    const href = itemEl.getAttribute("href") || "";
    if (!id || !href) continue;
    const mediaType = (itemEl.getAttribute("media-type") || "").toLowerCase();
    const properties = (getAttribute(itemEl, "properties") || "")
      .toLowerCase()
      .split(/\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const item: ManifestItem = {
      id,
      href,
      resolvedPath: resolveZipPath(opfDir, href),
      mediaType,
      properties,
    };
    manifestById.set(id, item);
    manifestItems.push(item);
  }

  let coverItem: ManifestItem | undefined;
  if (metadataEl) {
    for (const meta of getElementsByLocalName(metadataEl, "meta")) {
      const name = (meta.getAttribute("name") || "").toLowerCase();
      const content = meta.getAttribute("content");
      if (name === "cover" && content && manifestById.has(content)) {
        coverItem = manifestById.get(content);
        break;
      }
    }
  }
  if (!coverItem) {
    coverItem = manifestItems.find(
      (item) =>
        item.properties.includes("cover-image") || item.id.toLowerCase() === "cover-image"
    );
  }
  if (!coverItem) {
    coverItem = manifestItems.find(
      (item) =>
        item.mediaType.startsWith("image/") &&
        (item.id.toLowerCase().includes("cover") || item.href.toLowerCase().includes("cover"))
    );
  }

  const hasEmbeddedCover = Boolean(
    coverItem && findZipEntry(lookup, coverItem.resolvedPath)
  );

  return { metadata: parsedMetadata, hasEmbeddedCover };
}

export async function parseEpubBuffer(
  buffer: Buffer
): Promise<ParsedEbookContent & { metadata: ParsedEbookMetadata }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error("无法解析 EPUB 文件：压缩包已损坏或不是有效的 EPUB 格式");
  }

  const lookup = createZipLookup(zip);
  const parser = createXmlParser();

  const containerEntry = findZipEntry(lookup, "META-INF/container.xml");
  if (!containerEntry) {
    throw new Error("无效的 EPUB 文件：缺少 META-INF/container.xml");
  }

  const containerDoc = parseXmlText(
    parser,
    await containerEntry.async("text"),
    "无效的 EPUB 文件：META-INF/container.xml"
  );

  const rootfiles = getElementsByLocalName(containerDoc, "rootfile");
  let opfPath = "";
  for (const rf of rootfiles) {
    const fullPath = rf.getAttribute("full-path");
    if (fullPath && fullPath.trim()) {
      opfPath = normalizeZipPath(fullPath.trim());
      break;
    }
  }

  if (!opfPath) {
    throw new Error("无效的 EPUB 文件：container.xml 中未声明 OPF 路径");
  }

  const opfEntry = findZipEntry(lookup, opfPath);
  if (!opfEntry) {
    throw new Error(`无效的 EPUB 文件：找不到 OPF 描述文件 (${opfPath})`);
  }

  const opfDoc = parseXmlText(
    parser,
    await opfEntry.async("text"),
    "无效的 EPUB 文件：OPF 文件"
  );

  const opfDir = getDirname(opfPath);
  const metadataElements = getElementsByLocalName(opfDoc, "metadata");
  const metadataEl = metadataElements[0] ?? null;

  const parsedMetadata: ParsedEbookMetadata = {};

  if (metadataEl) {
    const titles = getElementsByLocalName(metadataEl, "title")
      .map((el) => normalizeWhitespace(el.textContent || ""))
      .filter(Boolean);
    if (titles.length > 0) {
      parsedMetadata.title = titles[0];
    }

    const creators = Array.from(
      new Set(
        getElementsByLocalName(metadataEl, "creator")
          .map((el) => normalizeWhitespace(el.textContent || ""))
          .filter(Boolean)
      )
    );
    if (creators.length > 0) {
      parsedMetadata.author = creators.join("、");
    }

    const descriptions = getElementsByLocalName(metadataEl, "description")
      .map((el) => stripHtmlTags(el.textContent || ""))
      .filter(Boolean);
    if (descriptions.length > 0) {
      parsedMetadata.summary = descriptions[0];
    }

    const publishers = getElementsByLocalName(metadataEl, "publisher")
      .map((el) => normalizeWhitespace(el.textContent || ""))
      .filter(Boolean);
    if (publishers.length > 0) {
      parsedMetadata.publisher = publishers[0];
    }

    const dateEls = getElementsByLocalName(metadataEl, "date");
    let rawDate: string | undefined;
    for (const el of dateEls) {
      const event = (getAttribute(el, "event") || "").toLowerCase();
      if (event === "publication") {
        rawDate = el.textContent || undefined;
        break;
      }
    }
    if (!rawDate && dateEls.length > 0) {
      rawDate = dateEls[0].textContent || undefined;
    }
    const normalizedDate = normalizePublishDate(rawDate);
    if (normalizedDate) {
      parsedMetadata.publishDate = normalizedDate;
    }

    const identifiers = getElementsByLocalName(metadataEl, "identifier");
    const isbn = extractIsbn(identifiers);
    if (isbn) {
      parsedMetadata.isbn = isbn;
    }
  }

  const manifestById = new Map<string, ManifestItem>();
  const manifestItems: ManifestItem[] = [];
  const manifestEls = getElementsByLocalName(opfDoc, "item");
  for (const itemEl of manifestEls) {
    const id = itemEl.getAttribute("id") || "";
    const href = itemEl.getAttribute("href") || "";
    if (!id || !href) continue;
    const mediaType = (itemEl.getAttribute("media-type") || "").toLowerCase();
    const propsRaw = getAttribute(itemEl, "properties") || "";
    const properties = propsRaw
      .toLowerCase()
      .split(/\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    const item: ManifestItem = {
      id,
      href,
      resolvedPath: resolveZipPath(opfDir, href),
      mediaType,
      properties,
    };
    manifestById.set(id, item);
    manifestItems.push(item);
  }

  // Locate embedded cover image via EPUB2 meta[name=cover] or EPUB3 properties="cover-image"
  let coverItem: ManifestItem | undefined;
  if (metadataEl) {
    const metaEls = getElementsByLocalName(metadataEl, "meta");
    for (const meta of metaEls) {
      const name = (meta.getAttribute("name") || "").toLowerCase();
      const content = meta.getAttribute("content");
      if (name === "cover" && content && manifestById.has(content)) {
        coverItem = manifestById.get(content);
        break;
      }
    }
  }
  if (!coverItem) {
    coverItem = manifestItems.find(
      (item) =>
        item.properties.includes("cover-image") || item.id.toLowerCase() === "cover-image"
    );
  }
  if (!coverItem) {
    coverItem = manifestItems.find(
      (item) =>
        item.mediaType.startsWith("image/") &&
        (item.id.toLowerCase().includes("cover") || item.href.toLowerCase().includes("cover"))
    );
  }

  if (coverItem) {
    const coverZipEntry = findZipEntry(lookup, coverItem.resolvedPath);
    if (coverZipEntry) {
      const coverBytes = await coverZipEntry.async("nodebuffer");
      if (coverBytes.length > 0) {
        parsedMetadata.coverBuffer = coverBytes;
        parsedMetadata.coverExt = inferCoverExt(coverItem.href, coverItem.mediaType);
      }
    }
  }

  // Locate TOC (EPUB3 nav.xhtml or EPUB2 toc.ncx)
  const tocTitleByPath = new Map<string, string>();
  const navItem = manifestItems.find((item) => item.properties.includes("nav"));
  if (navItem) {
    const navEntry = findZipEntry(lookup, navItem.resolvedPath);
    if (navEntry) {
      try {
        const navDoc = parser.parseFromString(await navEntry.async("text"), "application/xhtml+xml");
        for (const [k, v] of parseNavXhtmlToc(navDoc, navItem.resolvedPath).entries()) {
          tocTitleByPath.set(k, v);
        }
      } catch {
        // Fall back to spine/NCX if nav parsing fails
      }
    }
  }

  const spineEls = getElementsByLocalName(opfDoc, "spine");
  const spineEl = spineEls[0] ?? null;

  if (tocTitleByPath.size === 0 && spineEl) {
    const ncxId = spineEl.getAttribute("toc");
    let ncxItem = ncxId ? manifestById.get(ncxId) : undefined;
    if (!ncxItem) {
      ncxItem = manifestItems.find(
        (item) =>
          item.mediaType === "application/x-dtbncx+xml" ||
          item.resolvedPath.toLowerCase().endsWith(".ncx")
      );
    }
    if (ncxItem) {
      const ncxEntry = findZipEntry(lookup, ncxItem.resolvedPath);
      if (ncxEntry) {
        try {
          const ncxDoc = parser.parseFromString(await ncxEntry.async("text"), "application/xml");
          for (const [k, v] of parseNcxToc(ncxDoc, ncxItem.resolvedPath).entries()) {
            tocTitleByPath.set(k, v);
          }
        } catch {
          // Continue without NCX TOC titles
        }
      }
    }
  }

  if (!spineEl) {
    throw new Error("无效的 EPUB 文件：OPF 中缺少 spine 阅读顺序定义");
  }

  const itemrefs = getElementsByLocalName(spineEl, "itemref");
  const chapters: EbookChapter[] = [];
  const toc: { id: string; title: string; index: number }[] = [];

  for (const itemref of itemrefs) {
    const idref = itemref.getAttribute("idref");
    if (!idref) continue;
    const manifestItem = manifestById.get(idref);
    if (!manifestItem) continue;

    const chapterEntry = findZipEntry(lookup, manifestItem.resolvedPath);
    if (!chapterEntry) continue;

    const rawXhtml = await chapterEntry.async("text");
    let chapterDoc: Document;
    try {
      chapterDoc = parser.parseFromString(rawXhtml, "application/xhtml+xml");
    } catch {
      try {
        chapterDoc = parser.parseFromString(rawXhtml, "text/html");
      } catch {
        continue;
      }
    }

    const bodyEls = getElementsByLocalName(chapterDoc, "body");
    const contentRoot = bodyEls[0] ?? chapterDoc.documentElement;
    if (!contentRoot) continue;

    const chapterDir = getDirname(manifestItem.resolvedPath);
    const imgs = getElementsByLocalName(contentRoot, "img");
    for (const img of imgs) {
      const rawSrc = img.getAttribute("src");
      const resolvedSrc = await resolveImageSrcForChapter(rawSrc, chapterDir, lookup);
      if (resolvedSrc) {
        img.setAttribute("data-sanitized-src", resolvedSrc);
      } else if (img.hasAttribute("data-sanitized-src")) {
        img.removeAttribute("data-sanitized-src");
      }
    }

    const sanitizedHtml = serializeChildren(contentRoot).trim();
    const plainText = normalizeWhitespace(
      (contentRoot.textContent || "").replace(/\s+/g, " ")
    );

    const chapterIndex = chapters.length;
    let chapterTitle = tocTitleByPath.get(manifestItem.resolvedPath) || "";
    if (!chapterTitle) {
      const headings = [
        ...getElementsByLocalName(contentRoot, "h1"),
        ...getElementsByLocalName(contentRoot, "h2"),
      ];
      for (const heading of headings) {
        const headingText = normalizeWhitespace(heading.textContent || "");
        if (headingText) {
          chapterTitle = headingText;
          break;
        }
      }
    }
    if (!chapterTitle) {
      chapterTitle = `第 ${chapterIndex + 1} 章`;
    }

    const chapterId = `epub-ch-${chapterIndex}`;
    chapters.push({
      index: chapterIndex,
      id: chapterId,
      title: chapterTitle,
      html: sanitizedHtml,
      text: plainText,
    });
    toc.push({
      id: chapterId,
      title: chapterTitle,
      index: chapterIndex,
    });
  }

  if (chapters.length === 0) {
    throw new Error("EPUB 文件中未找到可阅读的章节内容");
  }

  return {
    format: "EPUB",
    title: parsedMetadata.title || "未命名电子书",
    author: parsedMetadata.author || "未知作者",
    chapters,
    toc,
    metadata: parsedMetadata,
  };
}
