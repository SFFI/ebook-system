"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

/** Theme tokens shared with the text reader's paginated card. */
interface PdfReaderTheme {
  proseSurface: string;
  border: string;
  idleBtn: string;
  muted: string;
}

interface PdfCanvasReaderProps {
  fileUrl: string;
  title: string;
  theme: PdfReaderTheme;
  initialPage?: number;
  fallbackTotalPages?: number;
  jumpTarget?: { page: number; nonce: number } | null;
  onPageChange?: (pageNumber: number, totalPages: number) => void;
}

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2.0;
const ZOOM_STEP = 0.25;

export function PdfCanvasReader({
  fileUrl,
  title,
  theme,
  initialPage = 1,
  fallbackTotalPages = 1,
  jumpTarget = null,
  onPageChange,
}: PdfCanvasReaderProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const docRef = useRef<PDFDocumentProxy | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;

  const [pageNumber, setPageNumber] = useState<number>(
    Math.max(1, Math.floor(initialPage))
  );
  const [totalPages, setTotalPages] = useState<number>(
    Math.max(1, fallbackTotalPages)
  );
  const [zoom, setZoom] = useState<number>(1.0);
  const [pageInput, setPageInput] = useState<string>(
    String(Math.max(1, Math.floor(initialPage)))
  );
  const [loadingDoc, setLoadingDoc] = useState<boolean>(true);
  const [renderingPage, setRenderingPage] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [docVersion, setDocVersion] = useState<number>(0);
  // Bumped by ResizeObserver so the fit-to-container scale recomputes
  const [sizeTick, setSizeTick] = useState<number>(0);

  useEffect(() => {
    let cancelled = false;
    setLoadingDoc(true);
    setError(null);

    async function loadPdf() {
      try {
        const pdfjsLib = await import("pdfjs-dist");
        pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";

        const res = await fetch(fileUrl, { credentials: "include" });
        if (!res.ok) {
          throw new Error(
            res.status === 403
              ? "您暂无权限读取该 PDF 文件"
              : "无法下载 PDF 文件"
          );
        }

        const buffer = await res.arrayBuffer();
        if (cancelled) return;

        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(buffer),
          useSystemFonts: true,
          cMapUrl: "/pdfjs/cmaps/",
          cMapPacked: true,
          standardFontDataUrl: "/pdfjs/standard_fonts/",
        });
        const loadedDoc = await loadingTask.promise;
        if (cancelled) {
          await loadedDoc.destroy();
          return;
        }

        docRef.current = loadedDoc;
        const numPages = Math.max(1, loadedDoc.numPages);
        const clampedStart = Math.min(numPages, Math.max(1, Math.floor(initialPage)));
        setTotalPages(numPages);
        setPageNumber(clampedStart);
        setPageInput(String(clampedStart));
        setDocVersion((v) => v + 1);
        setLoadingDoc(false);
        onPageChangeRef.current?.(clampedStart, numPages);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "PDF 文档加载失败"
          );
          setLoadingDoc(false);
        }
      }
    }

    loadPdf();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      if (docRef.current) {
        docRef.current.destroy().catch(() => {});
        docRef.current = null;
      }
    };
  }, [fileUrl, initialPage]);

  useEffect(() => {
    if (!jumpTarget) return;
    const maxP = Math.max(1, totalPages);
    const target = Math.min(maxP, Math.max(1, Math.floor(jumpTarget.page)));
    setPageNumber(target);
    setPageInput(String(target));
  }, [jumpTarget, totalPages]);

  // Recompute the fit-to-container scale whenever the viewport resizes
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const pdfDoc = docRef.current;
    if (!pdfDoc || loadingDoc) return;

    let cancelled = false;

    async function renderCurrentPage() {
      const canvas = canvasRef.current;
      if (!canvas || !docRef.current) return;

      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }

      setRenderingPage(true);
      try {
        const page = await docRef.current.getPage(pageNumber);
        if (cancelled) return;

        // Fit the whole page into the visible area by default; the zoom
        // control multiplies the fit scale (100% = entire page visible).
        const base = page.getViewport({ scale: 1 });
        const el = contentRef.current;
        const cw = el?.clientWidth ?? 0;
        const ch = el?.clientHeight ?? 0;
        const fit =
          cw > 0 && ch > 0
            ? Math.max(0.1, Math.min((cw - 8) / base.width, (ch - 8) / base.height))
            : 1;
        const viewport = page.getViewport({ scale: fit * zoom });
        const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const task = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = task;
        await task.promise;
        renderTaskRef.current = null;
      } catch (err: unknown) {
        const name = (err as { name?: string } | null)?.name;
        if (!cancelled && name !== "RenderingCancelledException") {
          setError("PDF 页面渲染失败");
        }
      } finally {
        if (!cancelled) {
          setRenderingPage(false);
        }
      }
    }

    renderCurrentPage();
    onPageChangeRef.current?.(pageNumber, totalPages);

    return () => {
      cancelled = true;
    };
  }, [docVersion, pageNumber, totalPages, zoom, loadingDoc, sizeTick]);

  const goToPage = useCallback(
    (target: number) => {
      const clamped = Math.min(totalPages, Math.max(1, Math.floor(target)));
      setPageNumber(clamped);
      setPageInput(String(clamped));
    },
    [totalPages]
  );

  function handleJumpSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = Number(pageInput);
    if (Number.isFinite(parsed) && parsed >= 1) {
      goToPage(parsed);
    } else {
      setPageInput(String(pageNumber));
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col sm:px-8 sm:py-6">
      <article
        className={`mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col overflow-hidden p-3.5 sm:rounded-2xl sm:p-10 ${theme.proseSurface}`}
      >
        {/* Compact Page Header — same style as the text paginated reader */}
        <div
          className={`mb-4 flex shrink-0 items-center justify-between gap-3 border-b pb-3 text-xs ${theme.border} ${theme.muted}`}
        >
          <span className="truncate font-medium">{title}</span>
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-semibold">
              第 {pageNumber} / {totalPages} 页
            </span>
            <div className="inline-flex items-center gap-0.5 rounded-lg border border-current/10 p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(MIN_ZOOM, +(z - ZOOM_STEP).toFixed(2)))}
                disabled={zoom <= MIN_ZOOM}
                aria-label="缩小 PDF"
                className={`rounded-md px-2 py-1 text-xs font-semibold disabled:opacity-40 ${theme.idleBtn}`}
              >
                -
              </button>
              <span className={`px-1 text-[11px] ${theme.muted}`}>
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(MAX_ZOOM, +(z + ZOOM_STEP).toFixed(2)))}
                disabled={zoom >= MAX_ZOOM}
                aria-label="放大 PDF"
                className={`rounded-md px-2 py-1 text-xs font-semibold disabled:opacity-40 ${theme.idleBtn}`}
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Canvas viewport — edge zones turn pages (same as text reader) */}
        <div
          ref={contentRef}
          onClick={(e) => {
            const sel = window.getSelection()?.toString().trim() ?? "";
            if (sel) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
            if (relX <= 0.28) {
              if (!loadingDoc && pageNumber > 1) goToPage(pageNumber - 1);
            } else if (relX >= 0.72) {
              if (!loadingDoc && pageNumber < totalPages) goToPage(pageNumber + 1);
            }
          }}
          className="relative flex min-h-0 flex-1 overflow-auto overscroll-contain select-text"
        >
        {loadingDoc && (
          <div className="flex h-full w-full items-center justify-center">
            <div className="flex items-center gap-3 rounded-xl bg-white px-5 py-3 text-sm text-slate-700 shadow">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
              <span>正在加载 PDF 文档...</span>
            </div>
          </div>
        )}

        {error && !loadingDoc && (
          <div className="mx-auto my-12 max-w-md rounded-xl border border-rose-200 bg-white p-6 text-center shadow-sm">
            <p className="text-sm font-medium text-rose-700">{error}</p>
          </div>
        )}

        <div
          className={`m-auto flex w-fit ${
            loadingDoc || error ? "hidden" : ""
          }`}
        >
          <div className="relative rounded-sm bg-white shadow-lg">
            {renderingPage && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/60 backdrop-blur-[1px]">
                <span className="rounded-full bg-slate-900/85 px-3 py-1 text-xs font-medium text-white">
                  正在渲染第 {pageNumber} 页...
                </span>
              </div>
            )}
            <canvas ref={canvasRef} className="block max-w-none" />
          </div>
        </div>
        </div>

        {/* Page-Turn Footer — same style as the text paginated reader */}
        <div className={`mt-4 flex shrink-0 items-center justify-between gap-3 border-t pt-3 ${theme.border}`}>
          <button
            type="button"
            disabled={loadingDoc || pageNumber <= 1}
            onClick={() => goToPage(pageNumber - 1)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${theme.idleBtn}`}
          >
            <ChevronLeft className="h-4 w-4" />
            <span>上一页</span>
          </button>

          <form onSubmit={handleJumpSubmit} className="flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={totalPages}
              aria-label="跳转页码"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              className={`w-16 rounded-md border border-current/10 bg-transparent px-2 py-1 text-center text-xs focus:border-indigo-500 focus:outline-none ${theme.muted}`}
            />
            <button
              type="submit"
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${theme.idleBtn}`}
            >
              跳转
            </button>
          </form>

          <button
            type="button"
            disabled={loadingDoc || pageNumber >= totalPages}
            onClick={() => goToPage(pageNumber + 1)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${theme.idleBtn}`}
          >
            <span>下一页</span>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </article>
    </div>
  );
}
