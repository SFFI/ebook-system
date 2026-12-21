import { saveCoverBuffer, validateRasterCoverFile } from "./storage";

export type MetadataSource = "weread" | "douban";

export interface ExternalBookMetadata {
  source: MetadataSource;
  externalId: string;
  title: string;
  subtitle: string | null;
  author: string;
  publisher: string | null;
  publishDate: string | null;
  isbn: string | null;
  rating: number | null;
  ratingCount: number | null;
  summary: string | null;
  coverUrl: string | null;
  sourceUrl: string | null;
}

export type FetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 8000;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const ALLOWED_COVER_HOST_SUFFIXES = [
  "doubanio.com",
  "douban.com",
  "weread.qq.com",
  "myqcloud.com",
  "qpic.cn",
  "qq.com",
  "media-amazon.com",
  "ssl-images-amazon.com",
];

const BROWSER_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json, text/html;q=0.9,*/*;q=0.8",
  "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
};

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, "—")
    .replace(/&ndash;/gi, "–")
    .replace(/&hellip;/gi, "…")
    .replace(/&#(\d+);/g, (_m, num: string) => {
      const cp = Number(num);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
        ? String.fromCodePoint(cp)
        : "";
    });
}

function stripHtml(raw: string): string {
  return decodeHtmlEntities(
    raw
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizePublishDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const ymd = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(trimmed);
  if (ymd) {
    const y = ymd[1];
    const m = ymd[2].padStart(2, "0");
    const d = ymd[3].padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  const ym = /(\d{4})[-/.](\d{1,2})/.exec(trimmed);
  if (ym) {
    return `${ym[1]}-${ym[2].padStart(2, "0")}-01`;
  }
  const y = /^(\d{4})$/.exec(trimmed);
  if (y) {
    return `${y[1]}-01-01`;
  }
  return null;
}

function normalizeIsbn(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[^0-9Xx]/g, "").toUpperCase();
  if (cleaned.length !== 10 && cleaned.length !== 13) return null;
  return cleaned;
}

function formatIsbnWithHyphens(isbn: string): string | null {
  const clean = normalizeIsbn(isbn);
  if (!clean || clean.length !== 13) return null;
  return `${clean.slice(0, 3)}-${clean.slice(3, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}-${clean.slice(12)}`;
}

function isAllowedCoverUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== "443") return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  // Reject raw IPv4 / IPv6 literals
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":") || host.startsWith("[")) {
    return false;
  }
  return ALLOWED_COVER_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

function detectRasterMagicExt(buf: Buffer): "jpg" | "png" | "webp" | "gif" | null {
  if (buf.length < 6) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return "png";
  }
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }
  if (
    buf.subarray(0, 6).toString("ascii") === "GIF87a" ||
    buf.subarray(0, 6).toString("ascii") === "GIF89a"
  ) {
    return "gif";
  }
  return null;
}

export async function searchWeReadBooks(
  query: string,
  fetcher: FetchLike = fetch
): Promise<ExternalBookMetadata[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const url = `https://weread.qq.com/web/search/global?keyword=${encodeURIComponent(trimmed)}&maxIdx=0&count=10`;
  const res = await fetcher(url, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: "https://weread.qq.com/",
    },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`微信读书接口响应异常（HTTP ${res.status}）`);
  }

  const data = (await res.json()) as {
    books?: Array<{
      bookInfo?: {
        bookId?: string | number;
        title?: string;
        author?: string;
        cover?: string;
        intro?: string;
        publisher?: string;
        publishTime?: string;
        isbn?: string;
        newRating?: number;
        newRatingCount?: number;
        deepLink?: string;
        readerLink?: string;
      };
    }>;
  };

  const list = Array.isArray(data.books) ? data.books : [];
  const results: ExternalBookMetadata[] = [];

  for (const entry of list) {
    const info = entry?.bookInfo;
    if (!info || !info.title?.trim()) continue;
    const rawRating =
      typeof info.newRating === "number" && info.newRating > 0
        ? Math.min(
            10,
            Math.max(
              0,
              Number(
                (info.newRating > 10
                  ? info.newRating / 100
                  : info.newRating
                ).toFixed(1)
              )
            )
          )
        : null;

    results.push({
      source: "weread",
      externalId: String(info.bookId ?? info.readerLink ?? results.length),
      title: info.title.trim(),
      subtitle: null,
      author: info.author?.trim() || "未知作者",
      publisher: info.publisher?.trim() || null,
      publishDate: normalizePublishDate(info.publishTime),
      isbn: normalizeIsbn(info.isbn),
      rating: rawRating,
      ratingCount:
        typeof info.newRatingCount === "number" && info.newRatingCount > 0
          ? Math.trunc(info.newRatingCount)
          : null,
      summary: info.intro?.trim() || null,
      coverUrl: info.cover?.trim() || null,
      sourceUrl: info.readerLink?.trim() || info.deepLink?.trim() || null,
    });
  }

  return results;
}

function extractDoubanField(infoHtml: string, label: string): string | null {
  const regex = new RegExp(
    `<span[^>]*class=["'][^"']*pl[^"']*["'][^>]*>\\s*${label}\\s*:?\\s*<\\/span>\\s*:?\\s*([\\s\\S]*?)(?:<br\\s*\\/?>|$)`,
    "i"
  );
  const m = regex.exec(infoHtml);
  if (!m?.[1]) return null;
  const value = stripHtml(m[1]);
  return value || null;
}

export function parseDoubanSubjectHtml(
  html: string,
  externalId: string,
  fallback?: { title?: string; author?: string; year?: string; coverUrl?: string }
): ExternalBookMetadata {
  let ldName = "";
  let ldIsbn = "";
  const ldAuthors: string[] = [];

  const ldMatch =
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      html
    );
  if (ldMatch?.[1]) {
    try {
      const ld = JSON.parse(ldMatch[1]) as {
        name?: string;
        isbn?: string;
        author?: Array<{ name?: string }> | { name?: string };
      };
      if (typeof ld.name === "string") ldName = ld.name.trim();
      if (typeof ld.isbn === "string") ldIsbn = ld.isbn.trim();
      if (Array.isArray(ld.author)) {
        for (const a of ld.author) {
          if (a?.name?.trim()) ldAuthors.push(a.name.trim());
        }
      } else if (ld.author?.name?.trim()) {
        ldAuthors.push(ld.author.name.trim());
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }

  const h1TitleMatch =
    /<h1[^>]*>[\s\S]*?<span[^>]*property=["']v:itemreviewed["'][^>]*>([\s\S]*?)<\/span>/i.exec(
      html
    );
  const rawTitle = h1TitleMatch?.[1] ? stripHtml(h1TitleMatch[1]) : "";
  let title = ldName || fallback?.title?.trim() || "";
  let subtitle: string | null = null;
  if (rawTitle) {
    const colonIdx = rawTitle.indexOf(":");
    const zhColonIdx = rawTitle.indexOf("：");
    const splitIdx =
      colonIdx > 0 && (zhColonIdx === -1 || colonIdx < zhColonIdx)
        ? colonIdx
        : zhColonIdx;
    if (splitIdx > 0) {
      title = rawTitle.slice(0, splitIdx).trim();
      subtitle = rawTitle.slice(splitIdx + 1).trim() || null;
    } else {
      title = rawTitle;
    }
  }

  const infoMatch = /<div[^>]*id=["']info["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const infoHtml = infoMatch?.[1] ?? "";

  const authorFromInfo = extractDoubanField(infoHtml, "作者");
  const publisher = extractDoubanField(infoHtml, "出版社");
  const pubYearRaw = extractDoubanField(infoHtml, "出版年");
  const isbnFromInfo = extractDoubanField(infoHtml, "ISBN");

  const author =
    (authorFromInfo && authorFromInfo.replace(/\s+/g, " ")) ||
    (ldAuthors.length > 0 ? ldAuthors.join(" / ") : "") ||
    fallback?.author?.trim() ||
    "未知作者";

  // Real Douban markup pads the value with whitespace:
  // <strong class="ll rating_num" property="v:average"> 8.9 </strong>
  const ratingMatch =
    /<strong[^>]*class=["'][^"']*rating_num[^"']*["'][^>]*>\s*([\d.]+)\s*<\/strong>/i.exec(
      html
    );
  const rating =
    ratingMatch?.[1] && Number.isFinite(Number(ratingMatch[1]))
      ? Math.min(10, Math.max(0, Number(Number(ratingMatch[1]).toFixed(1))))
      : null;

  // Real Douban markup puts votes on a span inside an <a class="rating_people">
  // without parentheses: <span property="v:votes">520107</span>人评价
  const ratingCountMatch =
    /property=["']v:votes["'][^>]*>(\d+)<\/span>\s*人评价/i.exec(html) ??
    /\((\d+)\s*人评价\)/.exec(html);
  const ratingCount = ratingCountMatch?.[1] ? Number(ratingCountMatch[1]) : null;

  let summary: string | null = null;
  const introBlockMatch =
    /<div[^>]*class=["'][^"']*related_info[^"']*["'][^>]*>[\s\S]*?<div[^>]*class=["'][^"']*intro[^"']*["'][^>]*>([\s\S]*?)<\/div>/i.exec(
      html
    );
  if (introBlockMatch?.[1]) {
    const paragraphs = Array.from(
      introBlockMatch[1].matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)
    )
      .map((m) => stripHtml(m[1]))
      .filter(Boolean);
    const combined =
      paragraphs.length > 0 ? paragraphs.join("\n\n") : stripHtml(introBlockMatch[1]);
    summary = combined || null;
  }

  let coverUrl = fallback?.coverUrl?.trim() || null;
  const mainPicMatch =
    /<div[^>]*id=["']mainpic["'][^>]*>[\s\S]*?<img[^>]+src=["']([^"']+)["']/i.exec(
      html
    );
  if (mainPicMatch?.[1]) {
    coverUrl = mainPicMatch[1].trim();
  } else {
    const ogImgMatch =
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
    if (ogImgMatch?.[1]) coverUrl = ogImgMatch[1].trim();
  }

  return {
    source: "douban",
    externalId,
    title: title || "未命名书籍",
    subtitle,
    author,
    publisher,
    publishDate: normalizePublishDate(pubYearRaw || fallback?.year),
    isbn: normalizeIsbn(isbnFromInfo || ldIsbn),
    rating,
    ratingCount,
    summary,
    coverUrl,
    sourceUrl: `https://book.douban.com/subject/${externalId}/`,
  };
}

async function fetchDoubanSubjectDetail(
  externalId: string,
  fetcher: FetchLike,
  fallback?: { title?: string; author?: string; year?: string; coverUrl?: string }
): Promise<ExternalBookMetadata> {
  const url = `https://book.douban.com/subject/${encodeURIComponent(externalId)}/`;
  const res = await fetcher(url, {
    headers: {
      ...BROWSER_HEADERS,
      Referer: "https://book.douban.com/",
    },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`豆瓣书籍详情获取失败（HTTP ${res.status}）`);
  }
  const html = await res.text();
  return parseDoubanSubjectHtml(html, externalId, fallback);
}

export async function searchDoubanBooks(
  query: string,
  fetcher: FetchLike = fetch
): Promise<ExternalBookMetadata[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  // Direct subject URL or numeric subject ID
  const urlIdMatch =
    /book\.douban\.com\/subject\/(\d+)/i.exec(trimmed) ??
    (/^\d{5,10}$/.test(trimmed) ? [trimmed, trimmed] : null);
  if (urlIdMatch?.[1]) {
    const detail = await fetchDoubanSubjectDetail(urlIdMatch[1], fetcher);
    return [detail];
  }

  const runSuggest = async (kw: string) => {
    const suggestUrl = `https://book.douban.com/j/subject_suggest?q=${encodeURIComponent(kw)}`;
    const res = await fetcher(suggestUrl, {
      headers: {
        ...BROWSER_HEADERS,
        Referer: "https://book.douban.com/",
      },
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`豆瓣搜索接口响应异常（HTTP ${res.status}）`);
    }
    const items = (await res.json()) as Array<{
      id?: string;
      title?: string;
      author_name?: string;
      year?: string;
      pic?: string;
      url?: string;
      type?: string;
    }>;
    return Array.isArray(items) ? items.filter((it) => it?.id && it?.type !== "m") : [];
  };

  let suggestItems = await runSuggest(trimmed);
  if (suggestItems.length === 0) {
    const formattedIsbn = formatIsbnWithHyphens(trimmed);
    if (formattedIsbn && formattedIsbn !== trimmed) {
      suggestItems = await runSuggest(formattedIsbn);
    }
  }

  const topItems = suggestItems.slice(0, 6);
  const enriched = await Promise.all(
    topItems.map(async (item) => {
      const base: ExternalBookMetadata = {
        source: "douban",
        externalId: String(item.id),
        title: item.title?.trim() || "未命名书籍",
        subtitle: null,
        author: item.author_name?.trim() || "未知作者",
        publisher: null,
        publishDate: normalizePublishDate(item.year),
        isbn: null,
        rating: null,
        ratingCount: null,
        summary: null,
        coverUrl: item.pic?.trim() || null,
        sourceUrl:
          item.url?.trim() || `https://book.douban.com/subject/${item.id}/`,
      };
      try {
        return await fetchDoubanSubjectDetail(String(item.id), fetcher, {
          title: base.title,
          author: base.author,
          year: item.year,
          coverUrl: base.coverUrl ?? undefined,
        });
      } catch {
        return base;
      }
    })
  );

  return enriched;
}

export async function searchExternalBookMetadata(
  source: "all" | MetadataSource,
  query: string,
  fetcher: FetchLike = fetch
): Promise<{ items: ExternalBookMetadata[]; warnings: string[] }> {
  const trimmed = query.trim();
  if (!trimmed) return { items: [], warnings: [] };

  if (source === "weread") {
    const items = await searchWeReadBooks(trimmed, fetcher);
    return { items, warnings: [] };
  }
  if (source === "douban") {
    const items = await searchDoubanBooks(trimmed, fetcher);
    return { items, warnings: [] };
  }

  const [wereadSettled, doubanSettled] = await Promise.allSettled([
    searchWeReadBooks(trimmed, fetcher),
    searchDoubanBooks(trimmed, fetcher),
  ]);

  const items: ExternalBookMetadata[] = [];
  const warnings: string[] = [];

  if (doubanSettled.status === "fulfilled") {
    items.push(...doubanSettled.value);
  } else {
    warnings.push(
      `豆瓣检索暂不可用：${doubanSettled.reason instanceof Error ? doubanSettled.reason.message : "网络超时"}`
    );
  }

  if (wereadSettled.status === "fulfilled") {
    items.push(...wereadSettled.value);
  } else {
    warnings.push(
      `微信读书检索暂不可用：${wereadSettled.reason instanceof Error ? wereadSettled.reason.message : "网络超时"}`
    );
  }

  return { items, warnings };
}

export async function fetchAndStoreRemoteCover(
  rawUrl: string,
  fetcher: FetchLike = fetch
): Promise<string> {
  let currentUrl = rawUrl.trim();
  if (!isAllowedCoverUrl(currentUrl)) {
    throw new Error("不允许拉取该来源的封面链接");
  }

  let res: Response | null = null;
  for (let hop = 0; hop < 4; hop++) {
    const response = await fetcher(currentUrl, {
      method: "GET",
      headers: {
        "User-Agent": BROWSER_HEADERS["User-Agent"],
        Accept: "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8",
      },
      redirect: "manual",
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error("封面重定向目标缺失");
      }
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isAllowedCoverUrl(nextUrl)) {
        throw new Error("封面重定向至未授权域名，已拦截");
      }
      currentUrl = nextUrl;
      continue;
    }

    if (!response.ok) {
      throw new Error(`拉取封面失败（HTTP ${response.status}）`);
    }
    res = response;
    break;
  }

  if (!res) {
    throw new Error("封面重定向次数过多");
  }

  const contentLen = Number(res.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLen) && contentLen > MAX_COVER_BYTES) {
    throw new Error("封面图片超过 5MB 限制");
  }

  const chunks: Buffer[] = [];
  if (res.body) {
    const reader = res.body.getReader();
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > MAX_COVER_BYTES) {
          await reader.cancel();
          throw new Error("封面图片超过 5MB 限制");
        }
        chunks.push(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const arrBuf = await res.arrayBuffer();
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_COVER_BYTES) {
      throw new Error("封面图片为空或超过 5MB 限制");
    }
    chunks.push(Buffer.from(arrBuf));
  }

  const buf = Buffer.concat(chunks);
  if (buf.length === 0 || buf.length > MAX_COVER_BYTES) {
    throw new Error("封面图片为空或超过 5MB 限制");
  }
  const ext = detectRasterMagicExt(buf);
  if (!ext) {
    throw new Error("目标地址不是有效的光栅图片（仅支持 JPG/PNG/WebP/GIF）");
  }

  const check = validateRasterCoverFile(`cover.${ext}`);
  if (!check.valid) {
    throw new Error(check.error);
  }
  return saveCoverBuffer(buf, check.ext);
}
