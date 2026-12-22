"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

interface PdfCanvasReaderProps {
  fileUrl: string;
  initialPage?: number;
  fallbackTotalPages?: number;
  jumpTarget?: { page: number; nonce: number } | null;
  onPageChange?: (pageNumber: number, totalPages: number) => void;
}

const BASE_SCALE = 1.35;
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2.0;
const ZOOM_STEP = 0.25;

export function PdfCanvasReader({
  fileUrl,
  initialPage = 1,
  fallbackTotalPages = 1,
  jumpTarget = null,
  onPageChange,
}: PdfCanvasReaderProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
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

        const viewport = page.getViewport({ scale: BASE_SCALE * zoom });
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
  }, [docVersion, pageNumber, totalPages, zoom, loadingDoc]);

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
    <div className="flex h-full flex-col">
      {/* PDF Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white/90 px-3 py-1.5 text-sm sm:px-4 sm:py-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loadingDoc || pageNumber <= 1}
            onClick={() => goToPage(pageNumber - 1)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
          >
            上一页
          </button>

          <span className="min-w-[92px] text-center text-xs font-semibold text-slate-700">
            第 {pageNumber} / {totalPages} 页
          </span>

          <button
            type="button"
            disabled={loadingDoc || pageNumber >= totalPages}
            onClick={() => goToPage(pageNumber + 1)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
          >
            下一页
          </button>

          <form onSubmit={handleJumpSubmit} className="ml-2 flex items-center gap-1">
            <input
              type="number"
              min={1}
              max={totalPages}
              aria-label="跳转页码"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-center text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200"
            >
              跳转
            </button>
          </form>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(MIN_ZOOM, +(z - ZOOM_STEP).toFixed(2)))}
            disabled={zoom <= MIN_ZOOM}
            aria-label="缩小 PDF"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            -
          </button>
          <span className="min-w-[48px] text-center text-xs font-medium text-slate-600">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(MAX_ZOOM, +(z + ZOOM_STEP).toFixed(2)))}
            disabled={zoom >= MAX_ZOOM}
            aria-label="放大 PDF"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            +
          </button>
        </div>
      </div>

      {/* Canvas Viewport */}
      <div className="relative flex-1 overflow-auto bg-slate-200/80 p-2 sm:p-6">
        {loadingDoc && (
          <div className="flex h-full items-center justify-center">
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
          className={`mx-auto flex w-fit justify-center ${
            loadingDoc || error ? "hidden" : "block"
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
    </div>
  );
}
