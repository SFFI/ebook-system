import { PDFDocument } from "pdf-lib";
import type { ParsedEbookContent, ParsedEbookMetadata } from "../types";

function formatPdfDate(date: Date | undefined): string | undefined {
  if (!date || Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

export async function parsePdfBuffer(
  buffer: Buffer,
  fallbackTitle?: string
): Promise<ParsedEbookContent> {
  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  } catch {
    throw new Error("无法解析 PDF 文件：文件已损坏或非有效 PDF 格式");
  }

  const totalPages = pdfDoc.getPageCount();
  const pdfTitle = pdfDoc.getTitle()?.trim() || undefined;
  const pdfAuthor = pdfDoc.getAuthor()?.trim() || undefined;
  const pdfSubject = pdfDoc.getSubject()?.trim() || undefined;
  const publishDate = formatPdfDate(pdfDoc.getCreationDate());

  const metadata: ParsedEbookMetadata = {};
  if (pdfTitle) metadata.title = pdfTitle;
  if (pdfAuthor) metadata.author = pdfAuthor;
  if (pdfSubject) metadata.summary = pdfSubject;
  if (publishDate) metadata.publishDate = publishDate;

  const title = pdfTitle || fallbackTitle?.trim() || "未命名 PDF";

  return {
    format: "PDF",
    title,
    author: pdfAuthor || "未知作者",
    chapters: [],
    toc: [],
    totalPages,
    metadata,
  };
}
