"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Edit3,
  Folder,
  FolderOpen,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { FlatCategoryItem } from "@/lib/categories";
import type { CategoryTreeNode } from "@/lib/types";

interface CategoriesManagerClientProps {
  initialFlat: FlatCategoryItem[];
  initialTree: CategoryTreeNode[];
}

interface CategoryFormState {
  name: string;
  slug: string;
  parentId: string;
  sortOrder: string;
  description: string;
}

const EMPTY_FORM: CategoryFormState = {
  name: "",
  slug: "",
  parentId: "",
  sortOrder: "0",
  description: "",
};

interface ToastState {
  type: "success" | "error";
  message: string;
}

function collectParentIdsWithChildren(nodes: CategoryTreeNode[]): number[] {
  const ids: number[] = [];
  const walk = (list: CategoryTreeNode[]) => {
    for (const n of list) {
      if (n.children.length > 0) {
        ids.push(n.id);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

function getDescendantIds(
  rootId: number,
  flat: FlatCategoryItem[]
): Set<number> {
  const childrenByParent = new Map<number, number[]>();
  for (const item of flat) {
    if (item.parentId !== null) {
      const list = childrenByParent.get(item.parentId) ?? [];
      list.push(item.id);
      childrenByParent.set(item.parentId, list);
    }
  }
  const excluded = new Set<number>([rootId]);
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const childId of childrenByParent.get(cur) ?? []) {
      if (!excluded.has(childId)) {
        excluded.add(childId);
        queue.push(childId);
      }
    }
  }
  return excluded;
}

interface OrderedFlatNode {
  item: FlatCategoryItem;
  depth: number;
  hasChildren: boolean;
}

function flattenTreeWithDepth(
  nodes: CategoryTreeNode[],
  depth = 0
): OrderedFlatNode[] {
  const result: OrderedFlatNode[] = [];
  for (const node of nodes) {
    result.push({
      item: {
        id: node.id,
        name: node.name,
        slug: node.slug,
        parentId: node.parentId,
        sortOrder: node.sortOrder,
        description: node.description,
        bookCount: node.bookCount,
        createdAt: "",
      },
      depth,
      hasChildren: node.children.length > 0,
    });
    if (node.children.length > 0) {
      result.push(...flattenTreeWithDepth(node.children, depth + 1));
    }
  }
  return result;
}

function getMaxDepth(nodes: CategoryTreeNode[], depth = 1): number {
  if (nodes.length === 0) return 0;
  let max = depth;
  for (const node of nodes) {
    if (node.children.length > 0) {
      max = Math.max(max, getMaxDepth(node.children, depth + 1));
    }
  }
  return max;
}

export function CategoriesManagerClient({
  initialFlat,
  initialTree,
}: CategoriesManagerClientProps) {
  const [flatList, setFlatList] = useState<FlatCategoryItem[]>(initialFlat);
  const [tree, setTree] = useState<CategoryTreeNode[]>(initialTree);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(
    () => new Set(collectParentIdsWithChildren(initialTree))
  );

  const [toast, setToast] = useState<ToastState | null>(null);

  // Modal states
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"create" | "edit">("create");
  const [modalTitle, setModalTitle] = useState("新建顶级分类");
  const [editingCategory, setEditingCategory] =
    useState<FlatCategoryItem | null>(null);
  const [form, setForm] = useState<CategoryFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [deletingCategory, setDeletingCategory] =
    useState<FlatCategoryItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const refreshCategories = async () => {
    const res = await fetch("/api/categories");
    if (!res.ok) return;
    const data = (await res.json()) as {
      flat: FlatCategoryItem[];
      tree: CategoryTreeNode[];
    };
    setFlatList(data.flat);
    setTree(data.tree);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      for (const id of collectParentIdsWithChildren(data.tree)) {
        next.add(id);
      }
      return next;
    });
  };

  const orderedNodes = useMemo(() => flattenTreeWithDepth(tree), [tree]);

  const excludedParentIds = useMemo(() => {
    if (modalMode === "edit" && editingCategory) {
      return getDescendantIds(editingCategory.id, flatList);
    }
    return new Set<number>();
  }, [modalMode, editingCategory, flatList]);

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const openCreateRoot = () => {
    setModalMode("create");
    setModalTitle("新建顶级分类");
    setEditingCategory(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setModalOpen(true);
  };

  const openCreateChild = (parent: FlatCategoryItem) => {
    setModalMode("create");
    setModalTitle(`新建子分类（上级：${parent.name}）`);
    setEditingCategory(null);
    setForm({
      ...EMPTY_FORM,
      parentId: String(parent.id),
      sortOrder: String(flatList.length + 1),
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (cat: FlatCategoryItem) => {
    setModalMode("edit");
    setModalTitle(`编辑分类：${cat.name}`);
    setEditingCategory(cat);
    setForm({
      name: cat.name,
      slug: cat.slug,
      parentId: cat.parentId !== null ? String(cat.parentId) : "",
      sortOrder: String(cat.sortOrder),
      description: cat.description ?? "",
    });
    setFormError(null);
    setModalOpen(true);
  };

  const closeModal = () => {
    if (submitting) return;
    setModalOpen(false);
    setEditingCategory(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.name.trim()) {
      setFormError("分类名称不能为空");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        name: form.name.trim(),
        slug: form.slug.trim() || undefined,
        parentId: form.parentId ? Number(form.parentId) : null,
        sortOrder: form.sortOrder.trim() === "" ? 0 : Number(form.sortOrder),
        description: form.description.trim() || null,
      };

      const url =
        modalMode === "edit" && editingCategory
          ? `/api/categories/${editingCategory.id}`
          : "/api/categories";
      const method = modalMode === "edit" ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        category?: FlatCategoryItem;
        error?: string;
      };

      if (!res.ok) {
        setFormError(data.error || "保存分类失败");
        return;
      }

      await refreshCategories();
      setModalOpen(false);
      setToast({
        type: "success",
        message:
          modalMode === "edit"
            ? `已更新分类「${data.category?.name ?? form.name}」`
            : `已创建分类「${data.category?.name ?? form.name}」`,
      });
    } catch {
      setFormError("网络请求失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!deletingCategory) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/categories/${deletingCategory.id}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setDeleteError(data.error || "删除分类失败");
        return;
      }
      await refreshCategories();
      setDeletingCategory(null);
      setToast({
        type: "success",
        message: `已删除分类「${deletingCategory.name}」`,
      });
    } catch {
      setDeleteError("网络请求失败，请稍后重试");
    } finally {
      setDeleteBusy(false);
    }
  };

  // Check if an ancestor is collapsed
  const isVisible = (item: FlatCategoryItem): boolean => {
    let curParent = item.parentId;
    const visited = new Set<number>();
    while (curParent !== null && !visited.has(curParent)) {
      visited.add(curParent);
      if (!expandedIds.has(curParent)) {
        return false;
      }
      const parentNode = flatList.find((x) => x.id === curParent);
      curParent = parentNode ? parentNode.parentId : null;
    }
    return true;
  };

  return (
    <div className="space-y-5">
      {toast && (
        <div
          role="status"
          className={`fixed right-5 top-20 z-50 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg ${
            toast.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="关闭提示"
            className="ml-2 rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900">
            分类目录
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            支持多级树形分类管理，共 {flatList.length} 个节点（顶级{" "}
            {tree.length} 个，最大层级 {getMaxDepth(tree)} 级）
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setExpandedIds(new Set(collectParentIdsWithChildren(tree)))
            }
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            全部展开
          </button>
          <button
            type="button"
            onClick={() => setExpandedIds(new Set())}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            全部折叠
          </button>
          <button
            type="button"
            onClick={openCreateRoot}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700"
          >
            <Plus className="h-4 w-4" />
            <span>新建顶级分类</span>
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {orderedNodes.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <Folder className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              暂无分类目录
            </p>
            <p className="mt-1 text-xs text-slate-500">
              点击「新建顶级分类」开始构建多级书库目录
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {orderedNodes.map(({ item, depth, hasChildren }) => {
              if (!isVisible(item)) return null;
              const expanded = expandedIds.has(item.id);

              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-3 px-5 py-3.5 transition hover:bg-slate-50/70 sm:flex-row sm:items-center"
                  style={{ paddingLeft: `${20 + depth * 28}px` }}
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    {hasChildren ? (
                      <button
                        type="button"
                        onClick={() => toggleExpand(item.id)}
                        aria-label={expanded ? `折叠 ${item.name}` : `展开 ${item.name}`}
                        className="mt-0.5 rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                      >
                        {expanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                    ) : (
                      <span className="mt-0.5 inline-block w-5 text-center text-xs text-slate-300">
                        •
                      </span>
                    )}

                    {hasChildren && expanded ? (
                      <FolderOpen className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                    ) : (
                      <Folder
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          depth === 0 ? "text-indigo-600" : "text-slate-400"
                        }`}
                      />
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {item.name}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-500">
                          {item.slug}
                        </span>
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                          {item.bookCount} 本书
                        </span>
                        <span className="text-[11px] text-slate-400">
                          排序: {item.sortOrder}
                        </span>
                      </div>
                      {item.description && (
                        <p className="mt-1 text-xs text-slate-500">
                          {item.description}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:justify-end">
                    <button
                      type="button"
                      onClick={() => openCreateChild(item)}
                      className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>新建子分类</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      aria-label={`编辑分类：${item.name}`}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>编辑</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteError(null);
                        setDeletingCategory(item);
                      }}
                      aria-label={`删除分类：${item.name}`}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>删除</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Category Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={modalTitle}
        >
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-bold text-slate-900">{modalTitle}</h3>
              <button
                type="button"
                onClick={closeModal}
                disabled={submitting}
                aria-label="关闭弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleSave}
              className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
            >
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
                >
                  {formError}
                </div>
              )}

              <div>
                <label
                  htmlFor="cat-name"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  分类名称 *
                </label>
                <input
                  id="cat-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="例如：科幻小说"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="cat-slug"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Slug（留空自动生成）
                  </label>
                  <input
                    id="cat-slug"
                    type="text"
                    value={form.slug}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, slug: e.target.value }))
                    }
                    placeholder="sci-fi"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cat-sort"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    排序权重
                  </label>
                  <input
                    id="cat-sort"
                    type="number"
                    value={form.sortOrder}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        sortOrder: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="cat-parent"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  父级分类
                </label>
                <select
                  id="cat-parent"
                  value={form.parentId}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, parentId: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                >
                  <option value="">无（作为顶级分类）</option>
                  {orderedNodes
                    .filter(({ item }) => !excludedParentIds.has(item.id))
                    .map(({ item, depth }) => (
                      <option key={item.id} value={item.id}>
                        {depth === 0
                          ? item.name
                          : `${"\u3000".repeat(depth - 1)}└ ${item.name}`}
                      </option>
                    ))}
                </select>
                {modalMode === "edit" && (
                  <p className="mt-1 text-[11px] text-slate-400">
                    为避免目录成环，自身及其所有子孙节点已自动排除。
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="cat-desc"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  分类描述
                </label>
                <textarea
                  id="cat-desc"
                  rows={3}
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  placeholder="简要说明该分类收录范围..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={submitting}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting ? "保存中..." : "保存分类"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingCategory && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除分类"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">
              确认删除分类「{deletingCategory.name}」？
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              删除后，该分类的直接子分类将自动提升为顶级分类，原归属此分类下的{" "}
              {deletingCategory.bookCount} 本书籍将自动解除分类绑定（不会删除任何书籍）。
            </p>
            {deleteError && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
              >
                {deleteError}
              </div>
            )}
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingCategory(null)}
                disabled={deleteBusy}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleteBusy}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deleteBusy ? "删除中..." : "确认删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
