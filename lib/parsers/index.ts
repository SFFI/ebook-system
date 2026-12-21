import type { BookFormat, ParsedEbookContent } from "../types";
import { parseEpubBuffer } from "./epub";
import { parseTxtBuffer } from "./txt";
import { parseMarkdownBuffer } from "./markdown";
import { parsePdfBuffer } from "./pdf";
import { parseMobiBuffer, parseAzw3Buffer } from "./mobi";

export { parseEpubBuffer, parseEpubMetadataOnly } from "./epub";
export {
  buildTxtBookIndex,
  parseTxtBuffer,
  parseTxtMetadataOnly,
  MAX_TXT_CHUNK_CHARS,
  type TxtBookIndex,
} from "./txt";
export { parseMarkdownBuffer } from "./markdown";
export { parsePdfBuffer } from "./pdf";
export {
  parseMobiBuffer,
  parseAzw3Buffer,
  parseMobiMetadataOnly,
  inspectMobiFileFast,
} from "./mobi";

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
    case "MOBI":
      return parseMobiBuffer(buffer, fallbackTitle, "MOBI");
    case "AZW3":
      return parseAzw3Buffer(buffer, fallbackTitle);
    default:
      throw new Error(`不支持的电子书格式: ${String(format)}`);
  }
}
