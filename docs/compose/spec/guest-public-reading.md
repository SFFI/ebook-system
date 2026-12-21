---
feature: guest-public-reading
status: delivered
updated: 2026-12-21
source: feat/ebook-system
---

# 免登录公开书籍阅读（Guest Public Reading）

## Report

**What was built** — 开放了首页（`/`）、公开书库（`/books`）、公开丛书（`/series`、`/series/[id]`）、书籍详情（`/books/[id]`）与在线阅读器（`/read/[id]`）的免登录公开阅读能力（严格仅放行 `PUBLIC` 书籍与包含公开卷册的丛书）；按用户要求，访客模式下完全隐藏个人书架、阅读进度与书签/笔记相关界面与写入请求，仅在导航栏与首页保留登录/注册入口；`/shelf`、`/notes`、`/admin/*` 以及全部个人/写入 API 保持严格登录校验。同时将 `books` 表新增并迁移补齐唯一 UUID 列 `public_id`，全站书籍阅读页、详情页与阅读/章节/文件接口均改为按 UUID 严格解析并拒绝顺序数字 ID（返回 `404`），杜绝枚举探测访问受限书籍。

**Verification** — `npm.cmd run typecheck`（PASS，0 错误）、`npm.cmd run test`（PASS，7 文件 / 36 项通过）、`npm.cmd run build`（PASS，Next.js 15.5.31 生产构建通过）、`npm.cmd run test:e2e`（PASS，7 项 Playwright 端到端测试通过，覆盖访客免登录公开阅读、隐藏个人区块、非公开书拦截与数字 ID 404 拒绝）、`npm.cmd run db:seed -- --reset`（PASS）。独立审查复审全部通过（Spec compliance / Correctness / Codebase consistency 均为 PASS）。

## [S1] Problem
当前电子书系统的全部浏览与阅读页面及公开只读接口均强制要求登录（`requirePageUser` / `requireApiUser`）。访客直接打开首页、公开书库、公开丛书或公开书籍链接时会被拦截跳转至登录页，无法直接浏览和阅读 `PUBLIC` 书籍。

## [S2] Design

### [S2.1] 访客公开身份与严格权限隔离
- 在 `lib/permissions.ts` 定义只读访客主体 `PUBLIC_READER_ACTOR = { id: 0, role: "USER", status: "ACTIVE" }`。
- `canUserAccessBook` 与 `getAccessibleBookIdsForUser` 对 `user.id <= 0` 严格只放行 `visibility = 'PUBLIC'` 的书籍，绝不放行 `RESTRICTED` 或 `PRIVATE` 书籍；`listBooksForUser` / `getBookDetailForUser` / `getBookReaderPayload` / `getBookTxtChapter` / `getBookFileForUser` / `listSeriesForUser` / `listCategoriesForUser` 复用同一权限模型，确保非公开书籍、丛书和分类计数对访客完全不可见且不泄露书名或正文。
- `lib/reading.ts` 中的个人数据查询（`listShelfForUser` / `listProgressForUser` / `listNotesForUser`）对 `user.id <= 0` 直接返回空数组作为纵深防护。

### [S2.2] API 路由访问契约
- `lib/auth.ts` 新增 `getApiUserOptional(request)` 用于可选身份解析。
- 以下只读接口允许未登录访客访问，但仅对 `PUBLIC` 资源返回 `200`：
  - `GET /api/books`、`GET /api/categories`、`GET /api/series`
  - `GET /api/books/[id]`、`GET /api/books/[id]/content`、`GET /api/books/[id]/chapter`、`GET /api/books/[id]/file`
  - `GET /api/series/[id]`
- 未登录访客访问非公开书籍（`RESTRICTED` / `PRIVATE`）或非公开丛书（无 `PUBLIC` 卷册）时，上述接口统一返回 `401`（`请先登录后访问此书` / `请先登录后查看该丛书`），区分于已登录但无权限用户的 `403`。
- 全部写入及个人数据接口保持强制登录：`/api/progress`、`/api/notes`、`/api/notes/[id]`、`/api/shelf`、`/api/shelf/[bookId]`、`/api/shelf/upload`、`/api/shelf/parse-preview`、`/api/books/[id]/request-public`、`/api/auth/me`、`/api/admin/*`。

### [S2.3] 页面放行与访客无个人区块体验
- 以下页面改用 `getPageUser()` 支持访客访问，并向下传递 `isAuthenticated`（或 `user = null`）：
  - `/`（首页）：仅展示公开书籍与公开丛书，隐藏「继续阅读」与个人快捷入口（书架/笔记/后台）。
  - `/books`（书库）：仅展示公开书籍、含公开书的分类与公开丛书。
  - `/books/[id]`（书籍详情）：仅公开书可查看；非公开书展示「请先登录后查看此书」提示与「前往登录」按钮（带 `next` 回跳，不泄露书名）。
  - `/series` 与 `/series/[id]`（丛书）：仅展示包含公开卷册的丛书；无公开卷册的丛书详情展示登录提示。
  - `/read/[id]`（在线阅读器）：仅公开书可阅读；非公开书展示「请先登录后阅读此书」提示与「前往登录」按钮。
- `/shelf`、`/notes`、`/admin/*` 保持强制登录校验，未登录访问跳转 `/login?next=...`。
- 按用户选定方案，访客模式下**完全隐藏个人功能区块，仅导航栏提供登录/注册**：
  - `Navbar` 对 `user = null` 仅展示首页、书库、丛书与「登录」「注册」入口，不展示「我的书架」「我的笔记」「管理后台」。
  - `BookCard` 与 `SeriesCatalogCard` 在 `isAuthenticated = false` 时隐藏「加入书架」按钮与阅读进度条/已读卷数区块。
  - `SeriesListClient` 与 `SeriesDetailClient` 在 `isAuthenticated = false` 时隐藏个人阅读进度区块与书架按钮。
  - `BookDetailClient` 在 `isAuthenticated = false` 时隐藏阅读进度区块、书架操作区以及完整的「书签与笔记」区块。
  - `EbookReaderClient` 在 `isAuthenticated = false` 时隐藏「添加书签」「新增笔记」「书签与笔记」按钮/抽屉与「已读 %」进度状态，完全不发起 `/api/progress` 或 `/api/notes` 请求；字号、行距、主题、目录（含 TXT 懒加载与搜索）、翻章功能保持完整可用。

### [S2.4] 书籍链接改用 UUID（防数字 ID 枚举探测）
- 在 `books` 表新增唯一索引列 `public_id TEXT`（UUIDv4，由 `crypto.randomUUID()` 生成），保留内部自增主键 `id` 供数据库外键与后台管理使用。
- 数据库迁移（`lib/db/index.ts`）对现有库中缺失 `public_id` 的书籍自动批量补齐 UUID，且 MOBI 重建表迁移完整保留 `public_id`。
- `BookItem` 暴露 `publicId`；`ReadingNoteItem` 暴露 `bookPublicId`（供「我的笔记」跳转链接使用）。
- 所有面向用户的书籍链接（首页、书库、书籍详情、阅读器、丛书卷册、我的书架、我的笔记、管理端「阅读」快捷链接）统一使用 `/read/${book.publicId}` 与 `/books/${book.publicId}`；阅读器内正文、TXT 懒加载章节、文件下载与详情读取接口（`/api/books/[id]` GET、`/content`、`/chapter`、`/file`）统一使用 `book.publicId` 构建 URL。
- `/read/[id]`、`/books/[id]` 与上述阅读/详情 API **严格按 `public_id` 查找书籍，不接受顺序数字 ID**：访问 `/read/1` 或 `/api/books/1/content` 等数字路径统一返回 `404`，杜绝通过递增数字 ID 探测受限/私有书籍；即便拿到非公开书籍的 UUID，仍执行严格的 `401`/`403` 服务端鉴权拦截。

### [S2.5] 自动化测试覆盖
- 新增 `tests/guest-public-access.test.ts` 覆盖访客访问公开/受限/私有书籍、公开/非公开丛书、懒加载 TXT 章节、文件下载、数字 ID 拒绝（404）以及写入接口 `401` 拦截矩阵。
- 更新并扩展 `tests/e2e/ebook-system.spec.ts`，验证未登录访客可直接浏览首页/书库/丛书并以 UUID 链接阅读公开书（含隐藏个人功能区块、非公开书拦截与数字 ID 拒绝），以及 `/shelf`、`/notes` 仍重定向至 `/login`。

## [S3] Out of Scope
- 不实现访客本地匿名进度/笔记存储（按要求不记录访客阅读进度与笔记）。
- 不开放访客上传书籍或公开申请接口。
- 不改变丛书页面 `/series/[id]` 的路由命名（仅对无公开卷册的丛书做好访客鉴权拦截）。

## Tasks
- [x] T1: 扩展数据库 `public_id` 迁移与书籍 UUID 路由解析逻辑 — acceptance: 现有及新建书籍均有唯一 UUID `public_id`，`/read/[id]`、`/books/[id]` 及对应阅读/详情/章节/文件接口严格按 UUID 解析并拒绝数字 ID 返回 404 (covers: S2.4, S2.5)
- [x] T2: 实现访客只读权限模型与公开 API 放行 — acceptance: `PUBLIC_READER_ACTOR` 仅可读取 `PUBLIC` 书籍/丛书/分类，非公开资源返回 `401`，写入与个人接口仍返回 `401`，单元测试全部通过 (depends: T1, covers: S2.1, S2.2, S2.5)
- [x] T3: 实现公开浏览页面、UUID 链接切换与访客无个人区块 UI — acceptance: 未登录访客可访问 `/`、`/books`、`/series`、`/series/[id]`、`/books/[publicId]`、`/read/[publicId]` 阅读公开书且界面完全隐藏书架/进度/笔记区块，全站书籍链接使用 UUID，非公开书提示登录，`/shelf` 与 `/notes` 仍重定向登录 (depends: T2, covers: S2.3, S2.4, S2.5)
- [x] T4: 全量验证与独立代码审查 — acceptance: `typecheck`、`test`、`build`、`test:e2e` 全部通过，独立审查无严重缺陷，并汇报交付状态 (depends: T3)

## Journey log
- Switching routes from numeric IDs to UUIDs requires auditing every `href=` (including cover links inside `BookCard`) and note-response builders (such as `updateReadingNote`) — not only primary title/CTA links and initial list endpoints — otherwise edited notes or cover clicks silently fall back to numeric IDs and hit 404.
