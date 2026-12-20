import type { BookFormat, ParsedEbookContent } from "../types";
import { parseEpubBuffer } from "./epub";
import { parseTxtBuffer } from "./txt";
import { parseMarkdownBuffer } from "./markdown";
import { parsePdfBuffer } from "./pdf";

export { parseEpubBuffer, parseEpubMetadataOnly } from "./epub";
export { parseTxtBuffer } from "./txt";
export { parseMarkdownBuffer } from "./markdown";
export { parsePdfBuffer } from "./pdf";

export async function parseEbookBuffer(
  format: BookFormat,
  buffer: Buffer,
  fallbackTitle?: string
): Promise<ParsedEbookContent> {
  switch (format) {
    case "EPUB": {
      const parsed = await parseEpubBuffer(buffer);
      if (!parsed.metadata.title && fallbackTitle?.trim()) {
        parsed.title = fallbackTitle.trim();
      }
      return parsed;
    }
    case "TXT":
      return parseTxtBuffer(buffer, fallbackTitle);
    case "MD":
      return parseMarkdownBuffer(buffer, fallbackTitle);
    case "PDF":
      return parsePdfBuffer(buffer, fallbackTitle);
    default:
      throw new Error(`不支持的电子书格式: ${String(format)}`);
  }
}
