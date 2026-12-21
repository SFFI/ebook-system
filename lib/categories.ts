import type { DatabaseSync } from "node:sqlite";
import { getDb, nowIso, withTransaction } from "./db";
import { getAccessibleBookIdsForUser } from "./permissions";
import type {
  CategoryRecord,
  CategoryTreeNode,
  UserRecord,
} from "./types";

export interface FlatCategoryItem {
  id: number;
  name: string;
  slug: string;
  parentId: number | null;
  sortOrder: number;
  description: string | null;
  bookCount: number;
  createdAt: string;
}

export function normalizeSlug(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9\u4e00-\u9fff-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || `item-${Date.now()}`;
}

export function ensureUniqueCategorySlug(
  base: string,
  db: DatabaseSync,
  excludeId?: number
): string {
  const normalized = normalizeSlug(base);
  let candidate = normalized;
  let suffix = 2;

  while (true) {
    const existing = (
      excludeId
        ? db
            .prepare("SELECT id FROM categories WHERE slug = ? AND id != ?")
            .get(candidate, excludeId)
        : db.prepare("SELECT id FROM categories WHERE slug = ?").get(candidate)
    ) as { id: number } | undefined;

    if (!existing) {
      return candidate;
    }
    candidate = `${normalized}-${suffix++}`;
  }
}

export function getDescendantCategoryIds(
  categoryId: number,
  db?: DatabaseSync
): number[] {
  const conn = db ?? getDb();
  const rows = conn
    .prepare("SELECT id, parent_id FROM categories")
    .all() as { id: number; parent_id: number | null }[];

  const childrenMap = new Map<number, number[]>();
  for (const row of rows) {
    if (row.parent_id !== null) {
      const list = childrenMap.get(row.parent_id) ?? [];
      list.push(row.id);
      childrenMap.set(row.parent_id, list);
    }
  }

  const visited = new Set<number>([categoryId]);
  const queue = [categoryId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenMap.get(current) ?? [];
    for (const childId of children) {
      if (!visited.has(childId)) {
        visited.add(childId);
        queue.push(childId);
      }
    }
  }

  return Array.from(visited);
}

export function listCategoriesForUser(
  user: Pick<UserRecord, "id" | "role" | "status">,
  db?: DatabaseSync
): { flat: FlatCategoryItem[]; tree: CategoryTreeNode[] } {
  const conn = db ?? getDb();
  const cats = conn
    .prepare(
      "SELECT * FROM categories ORDER BY sort_order ASC, id ASC"
    )
    .all() as unknown as CategoryRecord[];

  const accessibleIds = getAccessibleBookIdsForUser(user, conn);
  const countByCategory = new Map<number, number>();

  if (accessibleIds === null) {
    const counts = conn
      .prepare(
        "SELECT category_id, COUNT(*) AS cnt FROM books WHERE category_id IS NOT NULL GROUP BY category_id"
      )
      .all() as { category_id: number; cnt: number }[];
    for (const row of counts) {
      countByCategory.set(row.category_id, Number(row.cnt));
    }
  } else if (accessibleIds.length > 0) {
    const placeholders = accessibleIds.map(() => "?").join(", ");
    const counts = conn
      .prepare(
        `SELECT category_id, COUNT(*) AS cnt
         FROM books
         WHERE category_id IS NOT NULL AND id IN (${placeholders})
         GROUP BY category_id`
      )
      .all(...accessibleIds) as { category_id: number; cnt: number }[];
    for (const row of counts) {
      countByCategory.set(row.category_id, Number(row.cnt));
    }
  }

  const allFlat: FlatCategoryItem[] = cats.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    parentId: c.parent_id,
    sortOrder: c.sort_order,
    description: c.description,
    bookCount: countByCategory.get(c.id) ?? 0,
    createdAt: c.created_at,
  }));

  let flat = allFlat;
  if (user.role !== "ADMIN") {
    const childrenMap = new Map<number, number[]>();
    for (const item of allFlat) {
      if (item.parentId !== null) {
        const list = childrenMap.get(item.parentId) ?? [];
        list.push(item.id);
        childrenMap.set(item.parentId, list);
      }
    }
    const directCountMap = new Map(allFlat.map((f) => [f.id, f.bookCount]));
    const memo = new Map<number, number>();
    const subtreeCount = (id: number, visited = new Set<number>()): number => {
      if (memo.has(id)) return memo.get(id)!;
      if (visited.has(id)) return 0;
      visited.add(id);
      let sum = directCountMap.get(id) ?? 0;
      for (const childId of childrenMap.get(id) ?? []) {
        sum += subtreeCount(childId, visited);
      }
      memo.set(id, sum);
      return sum;
    };
    flat = allFlat.filter((item) => subtreeCount(item.id) > 0);
  }

  const nodeMap = new Map<number, CategoryTreeNode>();
  for (const item of flat) {
    nodeMap.set(item.id, {
      id: item.id,
      name: item.name,
      slug: item.slug,
      parentId: item.parentId,
      sortOrder: item.sortOrder,
      description: item.description,
      bookCount: item.bookCount,
      children: [],
    });
  }

  const tree: CategoryTreeNode[] = [];
  for (const item of flat) {
    const node = nodeMap.get(item.id)!;
    if (item.parentId !== null && nodeMap.has(item.parentId)) {
      nodeMap.get(item.parentId)!.children.push(node);
    } else {
      tree.push(node);
    }
  }

  return { flat, tree };
}

export function createCategory(
  input: {
    name: string;
    slug?: string;
    parentId?: number | null;
    sortOrder?: number;
    description?: string | null;
  },
  db?: DatabaseSync
): FlatCategoryItem {
  const conn = db ?? getDb();
  const name = input.name.trim();
  if (!name) {
    throw new Error("分类名称不能为空");
  }

  const parentId =
    input.parentId === null || input.parentId === undefined
      ? null
      : Number(input.parentId);
  if (parentId !== null) {
    if (!Number.isInteger(parentId) || parentId <= 0) {
      throw new Error("无效的父级分类 ID");
    }
    const parentExists = conn
      .prepare("SELECT id FROM categories WHERE id = ?")
      .get(parentId) as { id: number } | undefined;
    if (!parentExists) {
      throw new Error("指定的父级分类不存在");
    }
  }

  const slug = ensureUniqueCategorySlug(input.slug?.trim() || name, conn);
  const sortOrder =
    typeof input.sortOrder === "number" && Number.isFinite(input.sortOrder)
      ? Math.trunc(input.sortOrder)
      : 0;
  const description = input.description?.trim() || null;
  const createdAt = nowIso();

  const result = conn
    .prepare(
      `INSERT INTO categories (name, slug, parent_id, sort_order, description, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(name, slug, parentId, sortOrder, description, createdAt);

  return {
    id: Number(result.lastInsertRowid),
    name,
    slug,
    parentId,
    sortOrder,
    description,
    bookCount: 0,
    createdAt,
  };
}

export function updateCategory(
  id: number,
  input: {
    name?: string;
    slug?: string;
    parentId?: number | null;
    sortOrder?: number;
    description?: string | null;
  },
  db?: DatabaseSync
): FlatCategoryItem {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT * FROM categories WHERE id = ?")
    .get(id) as unknown as CategoryRecord | undefined;

  if (!existing) {
    throw new Error("分类不存在");
  }

  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  if (!nextName) {
    throw new Error("分类名称不能为空");
  }

  let nextParentId = existing.parent_id;
  if (input.parentId !== undefined) {
    nextParentId = input.parentId === null ? null : Number(input.parentId);
    if (nextParentId !== null) {
      if (!Number.isInteger(nextParentId) || nextParentId <= 0) {
        throw new Error("无效的父级分类 ID");
      }
      if (nextParentId === id) {
        throw new Error("不能将分类的父级设为自身");
      }
      const parentExists = conn
        .prepare("SELECT id FROM categories WHERE id = ?")
        .get(nextParentId) as { id: number } | undefined;
      if (!parentExists) {
        throw new Error("指定的父级分类不存在");
      }
      const descendants = getDescendantCategoryIds(id, conn);
      if (descendants.includes(nextParentId)) {
        throw new Error("不能将分类移动到自身的子分类下");
      }
    }
  }

  const nextSlug =
    input.slug !== undefined && input.slug.trim()
      ? ensureUniqueCategorySlug(input.slug.trim(), conn, id)
      : input.name !== undefined && input.name.trim() !== existing.name
        ? ensureUniqueCategorySlug(nextName, conn, id)
        : existing.slug;

  const nextSortOrder =
    typeof input.sortOrder === "number" && Number.isFinite(input.sortOrder)
      ? Math.trunc(input.sortOrder)
      : existing.sort_order;

  const nextDescription =
    input.description !== undefined
      ? input.description?.trim() || null
      : existing.description;

  conn
    .prepare(
      `UPDATE categories
       SET name = ?, slug = ?, parent_id = ?, sort_order = ?, description = ?
       WHERE id = ?`
    )
    .run(nextName, nextSlug, nextParentId, nextSortOrder, nextDescription, id);

  const countRow = conn
    .prepare("SELECT COUNT(*) AS cnt FROM books WHERE category_id = ?")
    .get(id) as { cnt: number };

  return {
    id,
    name: nextName,
    slug: nextSlug,
    parentId: nextParentId,
    sortOrder: nextSortOrder,
    description: nextDescription,
    bookCount: Number(countRow.cnt),
    createdAt: existing.created_at,
  };
}

export function deleteCategory(id: number, db?: DatabaseSync): void {
  const conn = db ?? getDb();
  const existing = conn
    .prepare("SELECT id FROM categories WHERE id = ?")
    .get(id) as { id: number } | undefined;

  if (!existing) {
    throw new Error("分类不存在");
  }

  withTransaction(conn, () => {
    conn
      .prepare("UPDATE categories SET parent_id = NULL WHERE parent_id = ?")
      .run(id);
    conn.prepare("DELETE FROM categories WHERE id = ?").run(id);
  });
}
