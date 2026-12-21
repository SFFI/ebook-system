"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileSearch,
  FolderOpen,
  FolderSearch,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Upload,
} from "lucide-react";
import { formatFileSize, VISIBILITY_LABELS } from "@/lib/format";
import type {
  BookFormat,
  BookVisibility,
  CategoryTreeNode,
  PublicUser,
} from "@/lib/types";
import type { SeriesSummary } from "@/lib/series";
import type {
  BatchImportSummary,
  DirectoryScanResult,
  ScannedBookCandidate,
} from "@/lib/import-scanner";

interface FlatCatOption {
  id: number;
  label: string;
}

function flattenCategories(
  nodes: CategoryTreeNode[],
  depth = 0
): FlatCatOption[] {
  const result: FlatCatOption[] = [];
  for (const node of nodes) {
    const prefix = depth === 0 ? "" : `${"\u3000".repeat(depth - 1)}└ `;
    result.push({ id: node.id, label: `${prefix}${node.name}` });
    if (node.children.length > 0) {
      result.push(...flattenCategories(node.children, depth + 1));
    }
  }
  return result;
}

function inferFormatFromName(filename: string): BookFormat | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".epub")) return "EPUB";
  if (lower.endsWith(".txt")) return "TXT";
  if (lower.endsWith(".pdf")) return "PDF";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "MD";
  if (lower.endsWith(".mobi") || lower.endsWith(".prc")) return "MOBI";
  if (lower.endsWith(".azw3")) return "AZW3";
  return null;
}

const COVER_EXTS = ["jpg", "jpeg", "png", "webp", "gif"];
const GENERIC_COVER_STEMS = ["cover", "封面", "front", "folder"];

interface LocalFolderCandidate {
  id: string;
  file: File;
  fileName: string;
  relativePath: string;
  subDir: string | null;
  format: BookFormat;
  coverFile: File | null;
}

function extractLocalFolderCandidates(fileList: File[]): LocalFolderCandidate[] {
  const coverMap = new Map<string, File>();
  const normalizedFiles = fileList.map((file) => {
    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    const parts = rel.split("/").filter(Boolean);
    const fileName = parts[parts.length - 1] || file.name;
    const dirParts = parts.slice(0, -1);
    // Align with server scan: first-level subdirectory under root folder
    const subDir = dirParts.length > 1 ? dirParts[1] : null;
    const dirKey = dirParts.join("/").toLowerCase();
    const ext = fileName.split(".").pop()?.toLowerCase() || "";
    const stem = fileName.slice(0, Math.max(0, fileName.length - ext.length - 1)).toLowerCase();

    if (COVER_EXTS.includes(ext)) {
      coverMap.set(`${dirKey}::${stem}`, file);
    }

    return { file, fileName, dirKey, subDir, rel };
  });

  const results: LocalFolderCandidate[] = [];
  for (const item of normalizedFiles) {
    const format = inferFormatFromName(item.fileName);
    if (!format) continue;
    const ext = item.fileName.split(".").pop()?.toLowerCase() || "";
    const stem = item.fileName.slice(0, Math.max(0, item.fileName.length - ext.length - 1)).toLowerCase();

    let coverFile: File | null = coverMap.get(`${item.dirKey}::${stem}`) ?? null;
    if (!coverFile) {
      for (const generic of GENERIC_COVER_STEMS) {
        const found = coverMap.get(`${item.dirKey}::${generic}`);
        if (found) {
          coverFile = found;
          break;
        }
      }
    }

    results.push({
      id: `${item.rel}-${item.file.size}-${results.length}`,
      file: item.file,
      fileName: item.fileName,
      relativePath: item.rel,
      subDir: item.subDir,
      format,
      coverFile,
    });
  }

  return results;
}

async function readDroppedDirectory(
  entry: FileSystemEntry,
  prefix: string,
  depth = 0,
  collectedCount = { count: 0 }
): Promise<File[]> {
  if (collectedCount.count >= 500 || depth > 5) return [];

  if (entry.isFile) {
    const fileEntry = entry as FileSystemFileEntry;
    return new Promise((resolve) => {
      fileEntry.file(
        (file) => {
          collectedCount.count++;
          try {
            Object.defineProperty(file, "webkitRelativePath", {
              value: prefix ? `${prefix}/${file.name}` : file.name,
              configurable: true,
            });
          } catch {
            // ignore if non-configurable
          }
          resolve([file]);
        },
        () => resolve([])
      );
    });
  }

  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const reader = dirEntry.createReader();
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const allEntries: FileSystemEntry[] = [];

    await new Promise<void>((resolve) => {
      const readBatch = () => {
        reader.readEntries(
          (batch) => {
            if (batch.length === 0) {
              resolve();
              return;
            }
            allEntries.push(...batch);
            readBatch();
          },
          () => resolve()
        );
      };
      readBatch();
    });

    const collected: File[] = [];
    for (const child of allEntries) {
      if (collectedCount.count >= 500) break;
      if (child.name.startsWith(".")) continue;
      collected.push(
        ...(await readDroppedDirectory(child, nextPrefix, depth + 1, collectedCount))
      );
    }
    return collected;
  }

  return [];
}

interface DirectoryImportPanelProps {
  categories: CategoryTreeNode[];
  seriesList: SeriesSummary[];
  users: PublicUser[];
  defaultScanDirectory?: string;
  onImported: () => Promise<void>;
  onClose: () => void;
}

export function DirectoryImportPanel({
  categories,
  seriesList,
  users,
  defaultScanDirectory = "/library/localStore",
  onImported,
  onClose,
}: DirectoryImportPanelProps) {
  const flatCategories = useMemo(
    () => flattenCategories(categories),
    [categories]
  );
  const nonAdminUsers = useMemo(
    () => users.filter((u) => u.role !== "ADMIN"),
    [users]
  );

  const [scanChannel, setScanChannel] = useState<"server" | "folder">("server");

  // Server directory scan state
  const [savedDefaultDir, setSavedDefaultDir] = useState<string>(
    defaultScanDirectory.trim() || "/library/localStore"
  );
  const [dirPath, setDirPath] = useState<string>(
    defaultScanDirectory.trim() || "/library/localStore"
  );
  const [savingDefaultDir, setSavingDefaultDir] = useState<boolean>(false);
  const [defaultDirNotice, setDefaultDirNotice] = useState<string | null>(null);
  const [recursive, setRecursive] = useState<boolean>(true);
  const [scanningServer, setScanningServer] = useState<boolean>(false);
  const [serverScanResult, setServerScanResult] =
    useState<DirectoryScanResult | null>(null);
  const [selectedServerPaths, setSelectedServerPaths] = useState<Set<string>>(
    () => new Set()
  );

  // Browser local folder scan state
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState<boolean>(false);
  const [localCandidates, setLocalCandidates] = useState<
    LocalFolderCandidate[]
  >([]);
  const [selectedLocalIds, setSelectedLocalIds] = useState<Set<string>>(
    () => new Set()
  );

  // Shared batch import options
  const [batchCategoryId, setBatchCategoryId] = useState<string>("");
  const [autoCategoryFromSubDir, setAutoCategoryFromSubDir] =
    useState<boolean>(true);
  const [batchSeriesId, setBatchSeriesId] = useState<string>("");
  const [batchTagsInput, setBatchTagsInput] = useState<string>("");
  const [batchVisibility, setBatchVisibility] =
    useState<BookVisibility>("PUBLIC");
  const [batchAllowedUserIds, setBatchAllowedUserIds] = useState<number[]>([]);
  const [skipDuplicates, setSkipDuplicates] = useState<boolean>(true);

  // Import status
  const [importing, setImporting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [summary, setSummary] = useState<BatchImportSummary | null>(null);

  async function handleScanServerDirectory(options?: { preserveSummary?: boolean }) {
    const trimmed = dirPath.trim();
    if (!trimmed) {
      setErrorMsg("请输入要扫描的服务器目录路径");
      return;
    }

    setErrorMsg(null);
    if (!options?.preserveSummary) {
      setSummary(null);
    }
    setScanningServer(true);
    try {
      const res = await fetch("/api/admin/books/scan-directory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dirPath: trimmed, recursive }),
      });
      const data = (await res.json()) as DirectoryScanResult & { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || "扫描目录失败");
        setServerScanResult(null);
        setSelectedServerPaths(new Set());
        return;
      }

      setServerScanResult(data);
      const initialSelected = new Set<string>();
      for (const item of data.items) {
        if (!item.alreadyImported && !item.parseError) {
          initialSelected.add(item.filePath);
        }
      }
      setSelectedServerPaths(initialSelected);
    } catch {
      setErrorMsg("网络请求失败，无法扫描目录");
    } finally {
      setScanningServer(false);
    }
  }

  async function handleSaveDefaultDirectory() {
    const trimmed = dirPath.trim();
    if (!trimmed) {
      setErrorMsg("请输入需要保存为默认的服务器目录路径");
      return;
    }
    setErrorMsg(null);
    setDefaultDirNotice(null);
    setSavingDefaultDir(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ serverScanDirectory: trimmed }),
      });
      const data = (await res.json()) as {
        serverScanDirectory?: string;
        error?: string;
      };
      if (!res.ok || !data.serverScanDirectory) {
        setErrorMsg(data.error || "保存默认扫描目录失败");
        return;
      }
      setSavedDefaultDir(data.serverScanDirectory);
      setDirPath(data.serverScanDirectory);
      setDefaultDirNotice(
        `已保存为默认扫描目录：${data.serverScanDirectory}（下次打开自动填充）`
      );
    } catch {
      setErrorMsg("网络请求失败，保存默认目录失败");
    } finally {
      setSavingDefaultDir(false);
    }
  }

  async function handleServerBatchImport() {
    if (!serverScanResult || selectedServerPaths.size === 0) {
      setErrorMsg("请先勾选至少一本待导入电子书");
      return;
    }

    setErrorMsg(null);
    setSummary(null);
    setImporting(true);
    try {
      const selectedItems = serverScanResult.items
        .filter((item) => selectedServerPaths.has(item.filePath))
        .map((item) => ({
          filePath: item.filePath,
          siblingCoverPath: item.siblingCoverPath,
          subDir: item.subDir,
          title: item.title,
          author: item.author,
        }));

      const res = await fetch("/api/admin/books/import-directory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: selectedItems,
          categoryId: batchCategoryId ? Number(batchCategoryId) : null,
          seriesId: batchSeriesId ? Number(batchSeriesId) : null,
          visibility: batchVisibility,
          allowedUserIds:
            batchVisibility === "RESTRICTED" ? batchAllowedUserIds : [],
          tags: batchTagsInput,
          autoCategoryFromSubDir,
          skipDuplicates,
        }),
      });
      const data = (await res.json()) as BatchImportSummary & { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || "批量导入失败");
        return;
      }

      setSummary(data);
      await onImported();
      // Re-scan directory state to reflect newly imported duplicates while keeping the result banner visible
      await handleScanServerDirectory({ preserveSummary: true });
    } catch {
      setErrorMsg("网络请求失败，批量导入未完成");
    } finally {
      setImporting(false);
    }
  }

  function applyLocalFileList(files: File[]) {
    const candidates = extractLocalFolderCandidates(files);
    setLocalCandidates(candidates);
    setSelectedLocalIds(new Set(candidates.map((c) => c.id)));
    setErrorMsg(
      candidates.length === 0
        ? "所选文件夹中未发现支持的电子书文件（.epub / .txt / .pdf / .md）"
        : null
    );
    setSummary(null);
  }

  async function handleFolderDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);

    const items = e.dataTransfer.items;
    if (items && items.length > 0) {
      const entries: FileSystemEntry[] = [];
      for (let i = 0; i < items.length; i++) {
        const entry = items[i].webkitGetAsEntry?.();
        if (entry) entries.push(entry);
      }
      if (entries.length > 0) {
        const allFiles: File[] = [];
        for (const entry of entries) {
          allFiles.push(...(await readDroppedDirectory(entry, "")));
        }
        if (allFiles.length > 0) {
          applyLocalFileList(allFiles);
          return;
        }
      }
    }

    if (e.dataTransfer.files?.length) {
      applyLocalFileList(Array.from(e.dataTransfer.files));
    }
  }

  async function handleLocalFolderBatchUpload() {
    const selected = localCandidates.filter((c) =>
      selectedLocalIds.has(c.id)
    );
    if (selected.length === 0) {
      setErrorMsg("请先勾选至少一本待上传的电子书");
      return;
    }

    setErrorMsg(null);
    setSummary(null);
    setImporting(true);
    try {
      const fd = new FormData();
      const entriesMeta: Array<{
        title: string;
        subDir: string | null;
        format: BookFormat;
        coverFieldName?: string;
      }> = [];

      selected.forEach((item, idx) => {
        fd.append("files", item.file, item.fileName);
        let coverFieldName: string | undefined;
        if (item.coverFile) {
          coverFieldName = `cover_${idx}`;
          fd.append(coverFieldName, item.coverFile, item.coverFile.name);
        }
        entriesMeta.push({
          title: "",
          subDir: item.subDir,
          format: item.format,
          coverFieldName,
        });
      });

      fd.set("entriesJson", JSON.stringify(entriesMeta));
      if (batchCategoryId) fd.set("categoryId", batchCategoryId);
      if (batchSeriesId) fd.set("seriesId", batchSeriesId);
      fd.set("visibility", batchVisibility);
      fd.set(
        "allowedUserIds",
        JSON.stringify(
          batchVisibility === "RESTRICTED" ? batchAllowedUserIds : []
        )
      );
      fd.set("tags", batchTagsInput);
      fd.set("autoCategoryFromSubDir", String(autoCategoryFromSubDir));
      fd.set("skipDuplicates", String(skipDuplicates));

      const res = await fetch("/api/books/batch-upload", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as BatchImportSummary & { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || "批量上传失败");
        return;
      }

      setSummary(data);
      setSelectedLocalIds(new Set());
      await onImported();
    } catch {
      setErrorMsg("网络请求失败，批量上传未完成");
    } finally {
      setImporting(false);
    }
  }

  function toggleBatchUserId(userId: number) {
    setBatchAllowedUserIds((prev) =>
      prev.includes(userId)
        ? prev.filter((id) => id !== userId)
        : [...prev, userId]
    );
  }

  function toggleServerPath(filePath: string) {
    setSelectedServerPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  }

  function toggleLocalId(id: string) {
    setSelectedLocalIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectableServerItems = useMemo(
    () =>
      (serverScanResult?.items ?? []).filter(
        (i) => !i.alreadyImported && !i.parseError
      ),
    [serverScanResult]
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
        {/* Sub-channel switcher */}
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-1.5">
          <button
            type="button"
            onClick={() => {
              setScanChannel("server");
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              scanChannel === "server"
                ? "bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200/80"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>扫描服务器目录</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setScanChannel("folder");
              setErrorMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              scanChannel === "folder"
                ? "bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200/80"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>扫描本地文件夹上传</span>
          </button>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
          >
            {errorMsg}
          </div>
        )}

        {summary && (
          <div
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 text-sm text-emerald-900"
          >
            <div className="flex flex-wrap items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>
                批量导入完成：成功 {summary.importedCount} 本，跳过重复{" "}
                {summary.skippedCount} 本，失败 {summary.failedCount} 本
              </span>
            </div>
            {summary.failedCount > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-rose-700">
                {summary.results
                  .filter((r) => r.status === "failed")
                  .slice(0, 5)
                  .map((r, i) => (
                    <li key={`${r.source}-${i}`}>
                      {r.title}：{r.reason}
                    </li>
                  ))}
              </ul>
            )}
          </div>
        )}

        {/* Channel 1: Server local directory scan */}
        {scanChannel === "server" && (
          <div className="space-y-4">
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              <div>
                <label
                  htmlFor="scan-server-dir-path"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  服务器书籍目录路径 *
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="scan-server-dir-path"
                    type="text"
                    value={dirPath}
                    onChange={(e) => {
                      setDirPath(e.target.value);
                      setDefaultDirNotice(null);
                    }}
                    placeholder="默认：/library/localStore"
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                  <button
                    type="button"
                    onClick={handleSaveDefaultDirectory}
                    disabled={
                      savingDefaultDir ||
                      scanningServer ||
                      !dirPath.trim() ||
                      dirPath.trim() === savedDefaultDir
                    }
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50"
                  >
                    {savingDefaultDir ? "保存中..." : "保存为默认目录"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleScanServerDirectory()}
                    disabled={scanningServer || importing}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {scanningServer ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FolderSearch className="h-3.5 w-3.5" />
                    )}
                    <span>{scanningServer ? "扫描中..." : "开始扫描"}</span>
                  </button>
                </div>
                {defaultDirNotice && (
                  <p className="mt-2 text-xs font-medium text-emerald-700">
                    {defaultDirNotice}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-600">
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={recursive}
                      onChange={(e) => setRecursive(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>递归扫描子目录（最多 5 层 / 500 本）</span>
                  </label>
                  <span className="text-slate-400">
                    默认扫描目录：{savedDefaultDir}（支持 EPUB / TXT / PDF / MD / MOBI / AZW3）
                  </span>
                </div>
              </div>
            </div>

            {serverScanResult && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      扫描结果：共 {serverScanResult.totalFound} 本
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                      可导入 {serverScanResult.newCount}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-600">
                      已入库 {serverScanResult.duplicateCount}
                    </span>
                    {serverScanResult.invalidCount > 0 && (
                      <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">
                        解析失败 {serverScanResult.invalidCount}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedServerPaths(
                          new Set(selectableServerItems.map((i) => i.filePath))
                        )
                      }
                      className="font-medium text-indigo-600 hover:text-indigo-800"
                    >
                      全选可导入
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedServerPaths(new Set())}
                      className="text-slate-500 hover:text-slate-700"
                    >
                      取消全选
                    </button>
                  </div>
                </div>

                {serverScanResult.items.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    该目录下未发现支持的电子书文件（.epub / .txt / .pdf / .md）
                  </p>
                ) : (
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {serverScanResult.items.map((item: ScannedBookCandidate) => {
                      const disabled = item.alreadyImported || Boolean(item.parseError);
                      const checked = selectedServerPaths.has(item.filePath);
                      return (
                        <label
                          key={item.filePath}
                          className={`flex items-start gap-3 rounded-lg border px-3 py-2 text-xs transition ${
                            disabled
                              ? "cursor-not-allowed border-slate-100 bg-slate-50/70 opacity-70"
                              : checked
                                ? "cursor-pointer border-indigo-300 bg-indigo-50/50"
                                : "cursor-pointer border-slate-200 bg-white hover:bg-slate-50"
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={disabled}
                            checked={checked}
                            onChange={() => toggleServerPath(item.filePath)}
                            className="mt-0.5 rounded border-slate-300 text-indigo-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                {item.format}
                              </span>
                              <span className="truncate font-semibold text-slate-900">
                                {item.title}
                              </span>
                              <span className="text-slate-500">
                                · {item.author}
                              </span>
                              {item.alreadyImported && (
                                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                                  已入库（跳过）
                                </span>
                              )}
                              {item.parseError && (
                                <span
                                  title={item.parseError}
                                  className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700"
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  解析失败
                                </span>
                              )}
                              {!item.parseError &&
                                (item.hasEmbeddedCover || item.siblingCoverPath) && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
                                    <ImageIcon className="h-3 w-3" />
                                    {item.siblingCoverPath
                                      ? "同目录封面"
                                      : "EPUB封面"}
                                  </span>
                                )}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                              <span className="truncate font-mono">
                                {item.relativePath}
                              </span>
                              <span>{formatFileSize(item.fileSize)}</span>
                              {item.subDir && (
                                <span className="text-indigo-500">
                                  子目录：{item.subDir}
                                </span>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Channel 2: Browser local folder scan & batch upload */}
        {scanChannel === "folder" && (
          <div className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleFolderDrop}
              className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
                dragging
                  ? "border-indigo-500 bg-indigo-50/70"
                  : "border-slate-300 bg-slate-50/70 hover:border-indigo-400"
              }`}
            >
              <FolderOpen className="mb-2 h-8 w-8 text-indigo-600" />
              <p className="text-sm font-semibold text-slate-800">
                选择本地文件夹或将整个书籍文件夹拖拽到此处
              </p>
              <p className="mt-1 text-xs text-slate-500">
                自动扫描其中全部 EPUB / TXT / PDF / MD / MOBI / AZW3 电子书，并自动匹配同目录封面图
              </p>
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({
                  webkitdirectory: "",
                  directory: "",
                } as React.InputHTMLAttributes<HTMLInputElement>)}
                onChange={(e) => {
                  if (e.target.files?.length) {
                    applyLocalFileList(Array.from(e.target.files));
                  }
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => folderInputRef.current?.click()}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                <span>选择本地文件夹</span>
              </button>
            </div>

            {localCandidates.length > 0 && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 text-xs">
                  <span className="font-semibold text-slate-900">
                    发现 {localCandidates.length} 本电子书，已勾选{" "}
                    {selectedLocalIds.size} 本
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedLocalIds(
                          new Set(localCandidates.map((c) => c.id))
                        )
                      }
                      className="font-medium text-indigo-600 hover:text-indigo-800"
                    >
                      全选
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedLocalIds(new Set())}
                      className="text-slate-500 hover:text-slate-700"
                    >
                      取消全选
                    </button>
                  </div>
                </div>

                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {localCandidates.map((item) => {
                    const checked = selectedLocalIds.has(item.id);
                    return (
                      <label
                        key={item.id}
                        className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 text-xs transition ${
                          checked
                            ? "border-indigo-300 bg-indigo-50/50"
                            : "border-slate-200 bg-white hover:bg-slate-50"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleLocalId(item.id)}
                          className="mt-0.5 rounded border-slate-300 text-indigo-600"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold text-white">
                              {item.format}
                            </span>
                            <span className="truncate font-semibold text-slate-900">
                              {item.fileName}
                            </span>
                            {item.coverFile && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
                                <ImageIcon className="h-3 w-3" />
                                已匹配封面
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                            <span className="truncate font-mono">
                              {item.relativePath}
                            </span>
                            <span>{formatFileSize(item.file.size)}</span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Batch import metadata & permission options */}
        <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div className="text-xs font-semibold text-slate-800">
            批量入库设置与权限策略
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label
                htmlFor="batch-category-id"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                默认分类
              </label>
              <select
                id="batch-category-id"
                value={batchCategoryId}
                onChange={(e) => setBatchCategoryId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">未分类（或按子目录自动归类）</option>
                {flatCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="batch-series-id"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                默认丛书
              </label>
              <select
                id="batch-series-id"
                value={batchSeriesId}
                onChange={(e) => setBatchSeriesId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              >
                <option value="">不指定丛书</option>
                {seriesList.map((s) => (
                  <option key={s.id} value={s.id}>
                    《{s.title}》
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="batch-tags-input"
                className="mb-1 block text-xs font-medium text-slate-700"
              >
                统一附加标签（逗号分隔）
              </label>
              <input
                id="batch-tags-input"
                type="text"
                value={batchTagsInput}
                onChange={(e) => setBatchTagsInput(e.target.value)}
                placeholder="例如：批量导入, 经典"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={autoCategoryFromSubDir}
                onChange={(e) => setAutoCategoryFromSubDir(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>有子目录时自动按一级子目录名归类</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={skipDuplicates}
                onChange={(e) => setSkipDuplicates(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>按文件哈希跳过重复书籍</span>
            </label>
          </div>

          {/* Batch Visibility */}
          <div className="space-y-2.5 pt-1">
            <div className="text-xs font-medium text-slate-700">可见性策略</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(["PUBLIC", "RESTRICTED", "PRIVATE"] as BookVisibility[]).map(
                (vis) => (
                  <label
                    key={vis}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                      batchVisibility === vis
                        ? "border-indigo-500 bg-indigo-50/80 text-indigo-900"
                        : "border-slate-200 bg-white text-slate-700 hover:border-slate-300"
                    }`}
                  >
                    <input
                      type="radio"
                      name="batch-book-visibility"
                      value={vis}
                      checked={batchVisibility === vis}
                      onChange={() => setBatchVisibility(vis)}
                      className="text-indigo-600"
                    />
                    <span>{VISIBILITY_LABELS[vis]}</span>
                  </label>
                )
              )}
            </div>

            {batchVisibility === "RESTRICTED" && (
              <div className="rounded-lg border border-indigo-200 bg-white p-3">
                <div className="mb-2 text-xs font-semibold text-indigo-900">
                  勾选授权读者（已选 {batchAllowedUserIds.length} 人）
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {nonAdminUsers.map((u) => {
                    const checked = batchAllowedUserIds.includes(u.id);
                    return (
                      <label
                        key={u.id}
                        className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs ${
                          checked
                            ? "border-indigo-300 bg-indigo-50 text-indigo-900"
                            : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleBatchUserId(u.id)}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        <span className="truncate font-medium">
                          {u.displayName}
                        </span>
                        <span className="text-slate-400">@{u.username}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Footer actions */}
      <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-6 py-4">
        <button
          type="button"
          onClick={onClose}
          disabled={importing}
          className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          关闭
        </button>

        {scanChannel === "server" ? (
          <button
            type="button"
            onClick={handleServerBatchImport}
            disabled={
              importing || scanningServer || selectedServerPaths.size === 0
            }
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
          >
            {importing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            <span>
              {importing
                ? "批量导入中..."
                : `批量导入所选 (${selectedServerPaths.size} 本)`}
            </span>
          </button>
        ) : (
          <button
            type="button"
            onClick={handleLocalFolderBatchUpload}
            disabled={importing || selectedLocalIds.size === 0}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
          >
            {importing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            <span>
              {importing
                ? "批量上传中..."
                : `批量上传导入 (${selectedLocalIds.size} 本)`}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
