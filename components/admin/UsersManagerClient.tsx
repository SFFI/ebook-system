"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Ban,
  CheckCircle2,
  Edit3,
  KeyRound,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { CoverArt } from "@/components/CoverArt";
import {
  VISIBILITY_LABELS,
  VISIBILITY_STYLES,
  formatDate,
} from "@/lib/format";
import type { SeriesSummary } from "@/lib/series";
import type {
  BookItem,
  CategoryTreeNode,
  PublicUser,
  UserRole,
  UserStatus,
} from "@/lib/types";

export interface AdminUserListItem extends PublicUser {
  grantedRestrictedCount: number;
  shelfCount: number;
}

interface HierarchicalCategoryOption {
  id: number;
  label: string;
  depth: number;
}

function flattenCategories(
  nodes: CategoryTreeNode[],
  depth = 0
): HierarchicalCategoryOption[] {
  const list: HierarchicalCategoryOption[] = [];
  for (const node of nodes) {
    const prefix = depth === 0 ? "" : `${"\u3000".repeat(depth - 1)}└ `;
    list.push({ id: node.id, label: `${prefix}${node.name}`, depth });
    if (node.children.length > 0) {
      list.push(...flattenCategories(node.children, depth + 1));
    }
  }
  return list;
}

interface UserFormState {
  username: string;
  displayName: string;
  email: string;
  password: string;
  role: UserRole;
  status: UserStatus;
}

const EMPTY_USER_FORM: UserFormState = {
  username: "",
  displayName: "",
  email: "",
  password: "",
  role: "USER",
  status: "ACTIVE",
};

type MatrixVisibilityFilter =
  | "ALL"
  | "GRANTED_RESTRICTED"
  | "UNGRANTED_RESTRICTED"
  | "PUBLIC"
  | "PRIVATE";

interface ToastState {
  type: "success" | "error";
  message: string;
}

interface UsersManagerClientProps {
  currentUserId: number;
  initialUsers: AdminUserListItem[];
  initialBooks: BookItem[];
  initialCategories: CategoryTreeNode[];
  initialSeries: SeriesSummary[];
  initialUserAccessMap: Record<number, number[]>;
}

export function UsersManagerClient({
  currentUserId,
  initialUsers,
  initialBooks,
  initialCategories,
  initialSeries,
  initialUserAccessMap,
}: UsersManagerClientProps) {
  const router = useRouter();
  const [users, setUsers] = useState<AdminUserListItem[]>(initialUsers);
  const [books, setBooks] = useState<BookItem[]>(initialBooks);
  const [userAccessMap, setUserAccessMap] = useState<
    Record<number, number[]>
  >(initialUserAccessMap);

  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");

  const [toast, setToast] = useState<ToastState | null>(null);

  // Create / Edit User Modal
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserListItem | null>(
    null
  );
  const [form, setForm] = useState<UserFormState>(EMPTY_USER_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [submittingForm, setSubmittingForm] = useState(false);

  // Status toggle busy state
  const [togglingUserId, setTogglingUserId] = useState<number | null>(null);

  // Delete modal state
  const [deletingUser, setDeletingUser] = useState<AdminUserListItem | null>(
    null
  );
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Per-user Book Access Assignment Modal
  const [accessUser, setAccessUser] = useState<AdminUserListItem | null>(null);
  const [initialGrantedIds, setInitialGrantedIds] = useState<Set<number>>(
    new Set()
  );
  const [selectedBookIds, setSelectedBookIds] = useState<Set<number>>(
    new Set()
  );
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessSaving, setAccessSaving] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);

  const [matrixSearch, setMatrixSearch] = useState("");
  const [matrixCategoryId, setMatrixCategoryId] = useState<string>("");
  const [matrixSeriesId, setMatrixSeriesId] = useState<string>("");
  const [matrixVisibilityFilter, setMatrixVisibilityFilter] =
    useState<MatrixVisibilityFilter>("ALL");

  const categoryOptions = useMemo(
    () => flattenCategories(initialCategories),
    [initialCategories]
  );

  const categoryDescendantsMap = useMemo(() => {
    const map = new Map<number, Set<number>>();
    const walk = (node: CategoryTreeNode): Set<number> => {
      const set = new Set<number>([node.id]);
      for (const child of node.children) {
        for (const id of walk(child)) {
          set.add(id);
        }
      }
      map.set(node.id, set);
      return set;
    };
    for (const root of initialCategories) {
      walk(root);
    }
    return map;
  }, [initialCategories]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const refreshUsers = async () => {
    const res = await fetch("/api/admin/users");
    if (!res.ok) return;
    const data = (await res.json()) as { users: AdminUserListItem[] };
    setUsers(data.users);
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter && u.role !== roleFilter) return false;
      if (statusFilter && u.status !== statusFilter) return false;
      if (q) {
        const match =
          u.username.toLowerCase().includes(q) ||
          u.displayName.toLowerCase().includes(q) ||
          (u.email ?? "").toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [users, searchQuery, roleFilter, statusFilter]);

  const openCreateModal = () => {
    setEditingUser(null);
    setForm(EMPTY_USER_FORM);
    setFormError(null);
    setFormModalOpen(true);
  };

  const openEditModal = (u: AdminUserListItem) => {
    setEditingUser(u);
    setForm({
      username: u.username,
      displayName: u.displayName,
      email: u.email ?? "",
      password: "",
      role: u.role,
      status: u.status,
    });
    setFormError(null);
    setFormModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!editingUser && !form.username.trim()) {
      setFormError("用户名不能为空");
      return;
    }
    if (!form.displayName.trim()) {
      setFormError("显示名称不能为空");
      return;
    }
    if (!editingUser && form.password.length < 6) {
      setFormError("新账号密码长度至少为 6 位");
      return;
    }
    if (editingUser && form.password && form.password.length < 6) {
      setFormError("重置密码长度至少为 6 位");
      return;
    }

    setSubmittingForm(true);
    try {
      const url = editingUser
        ? `/api/admin/users/${editingUser.id}`
        : "/api/admin/users";
      const method = editingUser ? "PATCH" : "POST";
      const payload = editingUser
        ? {
            displayName: form.displayName.trim(),
            email: form.email.trim() || null,
            role: form.role,
            status: form.status,
            ...(form.password ? { password: form.password } : {}),
          }
        : {
            username: form.username.trim(),
            displayName: form.displayName.trim(),
            email: form.email.trim() || null,
            password: form.password,
            role: form.role,
            status: form.status,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        user?: PublicUser;
        error?: string;
      };
      if (!res.ok) {
        setFormError(data.error || "保存用户失败");
        return;
      }

      await refreshUsers();
      setFormModalOpen(false);
      setToast({
        type: "success",
        message: editingUser
          ? `已更新用户「${data.user?.displayName ?? form.displayName}」`
          : `已创建用户「${data.user?.displayName ?? form.displayName}」`,
      });
    } catch {
      setFormError("网络请求失败，请稍后重试");
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleToggleStatus = async (u: AdminUserListItem) => {
    const nextStatus: UserStatus =
      u.status === "ACTIVE" ? "DISABLED" : "ACTIVE";
    setTogglingUserId(u.id);
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as { user?: PublicUser; error?: string };
      if (!res.ok) {
        setToast({ type: "error", message: data.error || "更新状态失败" });
        return;
      }
      await refreshUsers();
      setToast({
        type: "success",
        message:
          nextStatus === "ACTIVE"
            ? `已启用用户「${u.displayName}」`
            : `已禁用用户「${u.displayName}」并清除其活动会话`,
      });
    } catch {
      setToast({ type: "error", message: "网络请求失败，请稍后重试" });
    } finally {
      setTogglingUserId(null);
    }
  };

  const handleDeleteUser = async () => {
    if (!deletingUser) return;
    setDeleteBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${deletingUser.id}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setToast({ type: "error", message: data.error || "删除用户失败" });
        return;
      }
      await refreshUsers();
      setDeletingUser(null);
      setToast({
        type: "success",
        message: `已删除用户「${deletingUser.displayName}」`,
      });
    } catch {
      setToast({ type: "error", message: "网络请求失败，请稍后重试" });
    } finally {
      setDeleteBusy(false);
    }
  };

  const openAccessModal = (targetUser: AdminUserListItem) => {
    setAccessUser(targetUser);
    const cached = userAccessMap[targetUser.id] ?? [];
    setInitialGrantedIds(new Set(cached));
    setSelectedBookIds(new Set(cached));
    setMatrixSearch("");
    setMatrixCategoryId("");
    setMatrixSeriesId("");
    setMatrixVisibilityFilter("ALL");
    setAccessError(null);
    setAccessLoading(true);

    fetch(`/api/admin/users/${targetUser.id}/access`)
      .then(async (res) => {
        const data = (await res.json()) as {
          grantedBookIds?: number[];
          allBooks?: Array<BookItem & { userHasDirectGrant: boolean }>;
          error?: string;
        };
        if (!res.ok) {
          setAccessError(data.error || "加载书籍权限矩阵失败");
          return;
        }
        const granted = data.grantedBookIds ?? [];
        setInitialGrantedIds(new Set(granted));
        setSelectedBookIds(new Set(granted));
        setUserAccessMap((prev) => ({ ...prev, [targetUser.id]: granted }));
        if (Array.isArray(data.allBooks)) {
          setBooks(data.allBooks);
        }
      })
      .catch(() => {
        setAccessError("网络请求失败，请稍后重试");
      })
      .finally(() => {
        setAccessLoading(false);
      });
  };

  const toggleMatrixBook = (bookId: number) => {
    setSelectedBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) {
        next.delete(bookId);
      } else {
        next.add(bookId);
      }
      return next;
    });
  };

  const filteredMatrixBooks = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    const catId = matrixCategoryId ? Number(matrixCategoryId) : null;
    const catSet = catId
      ? categoryDescendantsMap.get(catId) ?? new Set([catId])
      : null;
    const serId = matrixSeriesId ? Number(matrixSeriesId) : null;

    return books.filter((b) => {
      if (catSet && (b.categoryId === null || !catSet.has(b.categoryId))) {
        return false;
      }
      if (serId && b.seriesId !== serId) {
        return false;
      }
      if (matrixVisibilityFilter === "GRANTED_RESTRICTED") {
        if (b.visibility !== "RESTRICTED" || !selectedBookIds.has(b.id)) {
          return false;
        }
      } else if (matrixVisibilityFilter === "UNGRANTED_RESTRICTED") {
        if (b.visibility !== "RESTRICTED" || selectedBookIds.has(b.id)) {
          return false;
        }
      } else if (matrixVisibilityFilter === "PUBLIC") {
        if (b.visibility !== "PUBLIC") return false;
      } else if (matrixVisibilityFilter === "PRIVATE") {
        if (b.visibility !== "PRIVATE") return false;
      }

      if (q) {
        const hay = [
          b.title,
          b.subtitle ?? "",
          b.author,
          b.isbn ?? "",
          b.categoryName ?? "",
          b.seriesTitle ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    books,
    matrixSearch,
    matrixCategoryId,
    categoryDescendantsMap,
    matrixSeriesId,
    matrixVisibilityFilter,
    selectedBookIds,
  ]);

  const filteredRestrictedIds = useMemo(
    () =>
      filteredMatrixBooks
        .filter((b) => b.visibility === "RESTRICTED")
        .map((b) => b.id),
    [filteredMatrixBooks]
  );

  const diffSummary = useMemo(() => {
    const restrictedBookIdSet = new Set(
      books.filter((b) => b.visibility === "RESTRICTED").map((b) => b.id)
    );
    const grantBookIds: number[] = [];
    const revokeBookIds: number[] = [];

    for (const id of selectedBookIds) {
      if (restrictedBookIdSet.has(id) && !initialGrantedIds.has(id)) {
        grantBookIds.push(id);
      }
    }
    for (const id of initialGrantedIds) {
      if (!selectedBookIds.has(id)) {
        revokeBookIds.push(id);
      }
    }
    const totalSelectedRestricted = Array.from(selectedBookIds).filter((id) =>
      restrictedBookIdSet.has(id)
    ).length;

    return { grantBookIds, revokeBookIds, totalSelectedRestricted };
  }, [books, selectedBookIds, initialGrantedIds]);

  const selectAllFilteredRestricted = () => {
    setSelectedBookIds((prev) => {
      const next = new Set(prev);
      for (const id of filteredRestrictedIds) {
        next.add(id);
      }
      return next;
    });
  };

  const clearFilteredRestricted = () => {
    setSelectedBookIds((prev) => {
      const next = new Set(prev);
      for (const id of filteredRestrictedIds) {
        next.delete(id);
      }
      return next;
    });
  };

  const handleSaveAccess = async () => {
    if (!accessUser) return;
    setAccessSaving(true);
    setAccessError(null);
    try {
      const res = await fetch(`/api/admin/users/${accessUser.id}/access`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          grantBookIds: diffSummary.grantBookIds,
          revokeBookIds: diffSummary.revokeBookIds,
        }),
      });
      const data = (await res.json()) as {
        granted?: number;
        revoked?: number;
        grantedBookIds?: number[];
        error?: string;
      };
      if (!res.ok) {
        setAccessError(data.error || "保存授权失败");
        return;
      }

      const updatedGranted = data.grantedBookIds ?? [];
      const updatedCount = updatedGranted.length;
      setUserAccessMap((prev) => ({
        ...prev,
        [accessUser.id]: updatedGranted,
      }));
      setUsers((prev) =>
        prev.map((u) =>
          u.id === accessUser.id
            ? { ...u, grantedRestrictedCount: updatedCount }
            : u
        )
      );
      setAccessUser(null);
      setToast({
        type: "success",
        message: `已保存「${accessUser.displayName}」的书籍授权（当前专属授权 ${updatedCount} 本）`,
      });
      router.refresh();
    } catch {
      setAccessError("网络请求失败，请稍后重试");
    } finally {
      setAccessSaving(false);
    }
  };

  const adminCount = users.filter((u) => u.role === "ADMIN").length;
  const activeReaderCount = users.filter(
    (u) => u.role === "USER" && u.status === "ACTIVE"
  ).length;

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
            用户与权限
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            共 {users.length} 个账号（管理员 {adminCount} 人，启用读者{" "}
            {activeReaderCount} 人）
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-indigo-700"
        >
          <Plus className="h-4 w-4" />
          <span>新建用户</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索用户名、显示名称或邮箱..."
              aria-label="搜索用户"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            aria-label="按角色筛选"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">全部角色</option>
            <option value="ADMIN">管理员</option>
            <option value="USER">读者</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="按状态筛选"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="">全部状态</option>
            <option value="ACTIVE">正常</option>
            <option value="DISABLED">已禁用</option>
          </select>
        </div>
      </div>

      {/* Users Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
              <tr>
                <th className="px-4 py-3">用户</th>
                <th className="px-4 py-3">角色</th>
                <th className="px-4 py-3">状态</th>
                <th className="px-4 py-3">专属授权</th>
                <th className="px-4 py-3">书架藏书</th>
                <th className="px-4 py-3">创建时间</th>
                <th className="px-4 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-6 py-12 text-center text-sm text-slate-400"
                  >
                    没有符合条件的用户
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const isSelf = u.id === currentUserId;
                  return (
                    <tr
                      key={u.id}
                      className="transition hover:bg-slate-50/70"
                    >
                      <td className="px-4 py-3.5">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                              u.role === "ADMIN"
                                ? "bg-indigo-600"
                                : "bg-slate-600"
                            }`}
                          >
                            {(u.displayName || u.username)
                              .trim()
                              .slice(0, 1)
                              .toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                              <span>{u.displayName}</span>
                              {isSelf && (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700">
                                  当前登录
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500">
                              @{u.username}
                              {u.email ? ` · ${u.email}` : ""}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            u.role === "ADMIN"
                              ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                              : "bg-slate-100 text-slate-700 border border-slate-200"
                          }`}
                        >
                          {u.role === "ADMIN" && (
                            <ShieldCheck className="h-3 w-3" />
                          )}
                          {u.role === "ADMIN" ? "管理员" : "读者"}
                        </span>
                      </td>

                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                            u.status === "ACTIVE"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-rose-200 bg-rose-50 text-rose-700"
                          }`}
                        >
                          {u.status === "ACTIVE" ? "正常" : "已禁用"}
                        </span>
                      </td>

                      <td className="px-4 py-3.5 text-xs font-medium text-slate-700">
                        {u.role === "ADMIN" ? (
                          <span className="text-indigo-600">
                            全部（管理员）
                          </span>
                        ) : (
                          <span>{u.grantedRestrictedCount} 本专属书</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-xs text-slate-600">
                        {u.shelfCount} 本
                      </td>

                      <td className="px-4 py-3.5 text-xs text-slate-500">
                        {formatDate(u.createdAt)}
                      </td>

                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex flex-wrap justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAccessModal(u)}
                            aria-label={`分配书籍权限：${u.displayName}`}
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            <span>分配书籍权限</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            aria-label={`编辑用户：${u.displayName}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>编辑</span>
                          </button>
                          <button
                            type="button"
                            disabled={isSelf || togglingUserId === u.id}
                            onClick={() => handleToggleStatus(u)}
                            aria-label={
                              u.status === "ACTIVE"
                                ? `禁用用户：${u.displayName}`
                                : `启用用户：${u.displayName}`
                            }
                            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${
                              u.status === "ACTIVE"
                                ? "border-amber-200 bg-white text-amber-700 hover:bg-amber-50"
                                : "border-emerald-200 bg-white text-emerald-700 hover:bg-emerald-50"
                            }`}
                          >
                            {u.status === "ACTIVE" ? (
                              <>
                                <Ban className="h-3.5 w-3.5" />
                                <span>禁用</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3.5 w-3.5" />
                                <span>启用</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isSelf}
                            onClick={() => setDeletingUser(u)}
                            aria-label={`删除用户：${u.displayName}`}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>删除</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit User Modal */}
      {formModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={editingUser ? "编辑用户" : "新建用户"}
        >
          <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="text-base font-bold text-slate-900">
                {editingUser
                  ? `编辑用户：${editingUser.displayName}`
                  : "新建用户"}
              </h3>
              <button
                type="button"
                onClick={() => setFormModalOpen(false)}
                disabled={submittingForm}
                aria-label="关闭弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveUser}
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

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="user-username"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    用户名 *
                  </label>
                  <input
                    id="user-username"
                    type="text"
                    required
                    disabled={Boolean(editingUser)}
                    value={form.username}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        username: e.target.value,
                      }))
                    }
                    placeholder="reader3"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="user-display-name"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    显示名称 *
                  </label>
                  <input
                    id="user-display-name"
                    type="text"
                    required
                    value={form.displayName}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        displayName: e.target.value,
                      }))
                    }
                    placeholder="读者3"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="user-email"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  邮箱（可选）
                </label>
                <input
                  id="user-email"
                  type="email"
                  value={form.email}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, email: e.target.value }))
                  }
                  placeholder="reader3@example.com"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="user-password"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  {editingUser
                    ? "重置密码（留空则不修改）"
                    : "初始密码（至少 6 位）*"}
                </label>
                <input
                  id="user-password"
                  type="password"
                  required={!editingUser}
                  minLength={editingUser ? undefined : 6}
                  value={form.password}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      password: e.target.value,
                    }))
                  }
                  placeholder={
                    editingUser ? "留空保持原密码不变" : "至少 6 位字符"
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="user-role"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    角色
                  </label>
                  <select
                    id="user-role"
                    value={form.role}
                    disabled={editingUser?.id === currentUserId}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        role: e.target.value as UserRole,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm disabled:bg-slate-100 focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="USER">读者（USER）</option>
                    <option value="ADMIN">管理员（ADMIN）</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="user-status"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    账号状态
                  </label>
                  <select
                    id="user-status"
                    value={form.status}
                    disabled={editingUser?.id === currentUserId}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        status: e.target.value as UserStatus,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="ACTIVE">正常（ACTIVE）</option>
                    <option value="DISABLED">已禁用（DISABLED）</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setFormModalOpen(false)}
                  disabled={submittingForm}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submittingForm}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submittingForm ? "保存中..." : "保存用户"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Per-User Book Access Assignment Modal */}
      {accessUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`分配书籍权限：${accessUser.displayName}`}
        >
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  分配书籍权限：{accessUser.displayName}（@{accessUser.username}）
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  勾选「指定用户」专属书籍以授予或撤销该读者的访问权限；公开书全员可见，私有书仅管理员可见
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAccessUser(null)}
                aria-label="关闭权限分配弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Filter Bar */}
            <div className="space-y-3 border-b border-slate-200 bg-slate-50/80 px-6 py-3.5">
              {accessError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
                >
                  {accessError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={matrixSearch}
                    onChange={(e) => setMatrixSearch(e.target.value)}
                    placeholder="搜索书名、作者、ISBN..."
                    aria-label="搜索授权书籍"
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <select
                  value={matrixCategoryId}
                  onChange={(e) => setMatrixCategoryId(e.target.value)}
                  aria-label="按分类筛选授权书籍"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">全部分类</option>
                  {categoryOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <select
                  value={matrixSeriesId}
                  onChange={(e) => setMatrixSeriesId(e.target.value)}
                  aria-label="按丛书筛选授权书籍"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">全部丛书</option>
                  {initialSeries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>

                <select
                  value={matrixVisibilityFilter}
                  onChange={(e) =>
                    setMatrixVisibilityFilter(
                      e.target.value as MatrixVisibilityFilter
                    )
                  }
                  aria-label="按授权状态筛选"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">全部可见性</option>
                  <option value="GRANTED_RESTRICTED">已授权专属书</option>
                  <option value="UNGRANTED_RESTRICTED">未授权专属书</option>
                  <option value="PUBLIC">公开书</option>
                  <option value="PRIVATE">私有书</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllFilteredRestricted}
                    disabled={filteredRestrictedIds.length === 0}
                    className="rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-40"
                  >
                    全选当前筛选专属书（{filteredRestrictedIds.length}）
                  </button>
                  <button
                    type="button"
                    onClick={clearFilteredRestricted}
                    disabled={filteredRestrictedIds.length === 0}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40"
                  >
                    清空当前筛选专属书
                  </button>
                </div>
                <div className="text-xs text-slate-600">
                  当前已授权专属书{" "}
                  <span className="font-semibold text-indigo-700">
                    {diffSummary.totalSelectedRestricted}
                  </span>{" "}
                  本 · 变更：
                  <span className="font-medium text-emerald-700">
                    +{diffSummary.grantBookIds.length}
                  </span>{" "}
                  /{" "}
                  <span className="font-medium text-rose-600">
                    -{diffSummary.revokeBookIds.length}
                  </span>
                </div>
              </div>
            </div>

            {/* Book Matrix List */}
            <div className="flex-1 overflow-y-auto px-6 py-4">
              {accessLoading ? (
                <div className="py-16 text-center text-sm text-slate-400">
                  正在加载书籍权限矩阵...
                </div>
              ) : filteredMatrixBooks.length === 0 ? (
                <div className="py-16 text-center text-sm text-slate-400">
                  没有符合当前筛选条件的书籍
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredMatrixBooks.map((book) => {
                    const isRestricted = book.visibility === "RESTRICTED";
                    const isPublic = book.visibility === "PUBLIC";
                    const isChecked = isRestricted && selectedBookIds.has(book.id);

                    return (
                      <div
                        key={book.id}
                        onClick={() => {
                          if (isRestricted) toggleMatrixBook(book.id);
                        }}
                        className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition ${
                          isRestricted
                            ? isChecked
                              ? "cursor-pointer border-indigo-300 bg-indigo-50/70"
                              : "cursor-pointer border-slate-200 bg-white hover:border-indigo-200 hover:bg-slate-50"
                            : "border-slate-200 bg-slate-50/50"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <CoverArt
                            title={book.title}
                            author={book.author}
                            coverUrl={book.coverUrl}
                            seed={book.id}
                            className="h-12 w-9 shrink-0 rounded"
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-semibold text-slate-900">
                                {book.title}
                              </span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                {book.format}
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span>{book.author}</span>
                              {book.categoryName && (
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                                  {book.categoryName}
                                </span>
                              )}
                              {book.seriesTitle && (
                                <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] text-indigo-700">
                                  《{book.seriesTitle}》
                                  {book.seriesOrder
                                    ? ` #${book.seriesOrder}`
                                    : ""}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div
                          className="shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isPublic && (
                            <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">
                              公开可见（全员默认）
                            </span>
                          )}
                          {book.visibility === "PRIVATE" && (
                            <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-xs font-medium text-rose-700">
                              仅管理员可见（不可授予）
                            </span>
                          )}
                          {isRestricted && (
                            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 shadow-2xs">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleMatrixBook(book.id)}
                                aria-label={`授权《${book.title}》`}
                                className="rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                              />
                              <span
                                className={
                                  isChecked
                                    ? "text-indigo-700"
                                    : "text-slate-500"
                                }
                              >
                                {isChecked ? "已授权" : "未授权"}
                              </span>
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-6 py-3.5">
              <div className="text-xs text-slate-500">
                {diffSummary.grantBookIds.length === 0 &&
                diffSummary.revokeBookIds.length === 0
                  ? "尚未修改授权，点击保存可确认当前状态"
                  : `待提交变更：新增授权 ${diffSummary.grantBookIds.length} 本，撤销授权 ${diffSummary.revokeBookIds.length} 本`}
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setAccessUser(null)}
                  disabled={accessSaving}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleSaveAccess}
                  disabled={accessSaving || accessLoading}
                  className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50"
                >
                  {accessSaving ? "保存中..." : "保存授权"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete User Confirmation Modal */}
      {deletingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="确认删除用户"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900">
              确认删除用户「{deletingUser.displayName}」？
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              将永久删除账号 @{deletingUser.username}
              ，同时清除其全部登录会话、书籍专属授权、书架记录、阅读进度与个人笔记。此操作不可恢复。
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingUser(null)}
                disabled={deleteBusy}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleDeleteUser}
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
