---
feature: ebook-system
status: delivered
updated: 2026-12-20
source: feat/ebook-system
---

# 电子书阅读与管理系统（Ebook Reading & Management System）

## Report

**What was built** — 面向团队与读者的全栈电子书阅读与管理系统（Next.js 15 App Router + TypeScript + Tailwind CSS + Node 24 原生 `node:sqlite`），分为管理端（`/admin/**`）与阅读客户端（`/`）：
- **管理端**：提供运营数据仪表盘（`/admin`）、双模式电子书导入（**单本书籍导入**：选择文件后即时解析并回填书名/作者/出版社/出版日期/ISBN/简介/内嵌封面提示，更换文件立即清空上一本元信息且保留抢先编辑，支持自由修改后保存；**本地目录扫描导入**：支持服务端目录只读扫描预览去重、按子目录自动归类与批量权限分配，以及浏览器本地文件夹选择/拖拽批量上传）、完整元数据与光栅封面上传编辑、按书授权与按用户批量分配书籍权限双向入口、多级防环分类树目录（`/admin/categories`）、丛书管理与卷册编排（`/admin/series`），以及账号生命周期与角色权限管理（`/admin/users`）。
- **客户端与在线阅读器**：提供首页继续阅读/上新/高分推荐/丛书专区（`/`）、多维检索与筛选书库（`/books`）、书籍详情与丛书卷序跳转（`/books/[id]`、`/series`）、个人书架状态管理（`/shelf`）、个人书签与划线笔记中心（`/notes`），以及支持 **EPUB / TXT / Markdown / PDF / MOBI** 五格式的沉浸式在线阅读器（`/read/[id]`），内置目录跳转、字号/行距/三套主题切换、自动进度续读与书签笔记。
- **安全与健壮性**：`scryptSync` 密码哈希 + SQLite 会话 Cookie；`PUBLIC`/`RESTRICTED`/`PRIVATE` 三态可见性在列表、详情、正文、HTTP Range 文件流、书架、进度和笔记全链路强校验（含权限撤销后即时拦截）；EPUB、Markdown 与 MOBI 均采用严格 DOM 白名单清洗阻断 XSS；PDF 解析支持畸形日期/压缩 `/ObjStm`/UTF-16BE 容错与快速结构校验；MOBI 支持 PalmDOC LZ77/未压缩解压、EXTH 元数据/封面/内嵌图片 `recindex` 解析与 DRM 拦截；动态封面接口 `/uploads/covers/[filename]` 兼容生产 `next start` 运行期新上传封面；数据库启动时自动平滑迁移旧表约束与索引。

**Verification** —
- `npm.cmd run typecheck`: **PASS**（0 TypeScript errors）
- `npm.cmd run test`: **PASS**（5 test files，28/28 passed：数据库 schema 与外键约束及旧库 `MOBI` 约束迁移、scrypt 认证与三态权限矩阵、EPUB/TXT/MD/PDF/MOBI 解析与 XSS/光栅封面/畸形日期/DRM 拦截、分类防环与撤销后防越权集成测试、单本快速元数据解析与本地目录扫描去重批量导入测试）
- `npm.cmd run build`: **PASS**（Next.js 15.5.31 生产构建 0 警告，全部 42 条路由通过）
- `npm.cmd run test:e2e`: **PASS**（5/5 Playwright 真实 Chromium E2E 套件通过，覆盖管理端全流程含单本自动解析/更换文件清空旧信息/`.mobi` 上传解析与在线阅读/本地目录扫描批量导入、跨用户权限隔离、书库/丛书/书架/笔记、动态封面下发，以及五格式在线阅读器含 PDF Canvas 渲染与进度持久化）
- `npm.cmd run db:seed -- --reset`: **PASS**（3 用户、8 分类、2 丛书、8 本多格式演示书、4 书架、2 进度、3 笔记）
- **真实书库只读实测（`Z:\小说\localStore`）**：扫描全部 344 本支持格式书籍（约 5.7GB，含 137 PDF / 61 EPUB / 12 TXT / 134 MOBI）耗时 27.4 秒，342 本正常解析（134 本 MOBI 均成功读取 EXTH 元数据与内嵌封面），仅 2 本原文件压缩包已损坏的 EPUB 安全标出，源文件零修改。
- **Independent Review**: T1–T7 独立评审检出 3 项 Critical 并修复复审 **PASS**；T8 独立评审结论 **PASS**（0 Critical），并同步收口全部 6 项 Minor 边界改进。

## [S1] Problem
需要一套开箱即用、兼顾管理端与读者客户端的电子书阅读与管理系统，解决以下核心诉求：
1. **管理端精细权限控制**：管理员能够精确控制具体哪本书被哪个用户看到，并支持书籍元数据、多级目录分类、丛书与用户账号的完整维护。
2. **完整的书籍元信息编辑**：支持录入与编辑封面、标题、作者、评分、出版社、出版日期、ISBN、文件格式、阅读状态、标签、所属分类与丛书卷序等信息，并在上传 EPUB 时自动提取元数据与封面。
3. **沉浸式在线阅读与个人书架**：读者在客户端浏览获授权的书目列表（展示封面、标题、作者、出版日期、出版社、评分等），将书籍加入书架并分类管理阅读状态，在线阅读 EPUB / TXT / Markdown / PDF 书籍，自动记忆阅读进度并支持目录跳转、主题字号调节与个人书签/笔记。

## [S2] Design

### [S2.1] 整体架构与技术栈
- **单仓库全栈 Web 应用**：Next.js（App Router + TypeScript + Tailwind CSS + Lucide Icons）。
- **路由分区**：
  - 阅读客户端：`/login`、`/`、`/books`、`/books/[id]`、`/series`、`/series/[id]`、`/shelf`、`/notes`、`/read/[id]`
  - 管理后台：`/admin`、`/admin/books`、`/admin/categories`、`/admin/series`、`/admin/users`
  - 后端 API：`/api/auth/**`、`/api/books/**`、`/api/categories/**`、`/api/series/**`、`/api/shelf/**`、`/api/progress/**`、`/api/notes/**`、`/api/admin/**`
- **持久化存储**：本地 SQLite（Node 24 原生 `node:sqlite` `DatabaseSync` + 类型安全 SQL 仓储层与显式 DDL 迁移），默认数据库路径 `data/ebook.db`（支持环境变量 `DATABASE_PATH` 覆盖，便于测试隔离）。
- **文件隔离存储**：
  - 电子书原始文件保存在 `data/books/`，统一经鉴权与权限校验接口 `/api/books/[id]/file` 下发，杜绝未授权直链下载。
  - 书籍封面保存在 `public/uploads/covers/`，由 `/api/books/[id]/cover` 或静态路径提供，未上传封面时前端按书籍标题与分类生成统一风格的占位书封。
- **PDF 渲染**：前端使用 `pdfjs-dist`，在构建/启动时将 worker 脚本拷贝至 `public/pdf.worker.min.mjs`，确保在线渲染稳定且可自动化测试。

### [S2.2] 用户认证与权限可见性模型
- **角色与账号**：
  - 角色：`ADMIN`（管理员，可访问管理端并查看全部书籍）与 `USER`（普通读者，仅可访问阅读客户端与获授权书籍）。
  - 账号状态：`ACTIVE`（正常）与 `DISABLED`（禁用后拒绝登录并立即失效已有会话）。
  - 密码加密：使用 Node 原生 `crypto.scryptSync` + 随机 16 字节盐 + `crypto.timingSafeEqual` 校验。
  - 会话管理：SQLite `sessions` 表存储会话令牌（有效期 7 天），通过 `HttpOnly`、`SameSite=Lax`、`Path=/` Cookie `ebook_session` 传递，支持主动登出与服务端实时校验。
- **三态书籍可见性**：
  - `PUBLIC`（公开）：所有登录且状态为 `ACTIVE` 的用户可见、可阅读、可加入书架。
  - `RESTRICTED`（指定用户可见）：仅 `ADMIN` 及 `book_user_access` 表中被授权的具体用户可见。
  - `PRIVATE`（仅管理员）：仅 `ADMIN` 可见。
- **双向权限控制入口**：
  - **按书授权**：管理员在 `/admin/books` 创建或编辑书籍时，可将可见性设为 `RESTRICTED` 并勾选可见用户，或通过书籍列表的「权限」弹窗即时调整。
  - **按用户授权**：管理员在 `/admin/users` 点击某用户的「分配书籍权限」，可按分类、丛书、关键词筛选全部书籍，查看其当前可见状态（公开/已授权/未授权/私有），并批量勾选或取消勾选授权。
- **安全边界**：所有书籍列表、详情、文件流、书架写入、进度保存、笔记写入接口均通过统一的 `canUserAccessBook(user, bookId)` 校验，未授权书籍在列表中完全隐藏，直连详情/阅读/文件接口返回 `403`/`404`。

### [S2.3] 数据模型与约束契约
- `users`：`id`、`username`(唯一)、`display_name`、`email`、`password_hash`、`role`(`ADMIN`|`USER`)、`status`(`ACTIVE`|`DISABLED`)、`created_at`、`updated_at`
- `sessions`：`id`、`user_id`(FK CASCADE)、`expires_at`、`created_at`
- `categories`：`id`、`name`、`slug`(唯一)、`parent_id`(自引用 FK SET NULL)、`sort_order`、`description`、`created_at`
  - 树形约束：禁止将分类父级设为自身或自身任意子孙节点（防止成环）；删除父分类时子分类自动提升为顶级分类（`parent_id = NULL`），其下书籍自动解除分类绑定（`category_id = NULL`）。
- `series`：`id`、`title`、`slug`(唯一)、`description`、`cover_path`、`publisher`、`created_at`、`updated_at`
- `books`：`id`、`title`、`subtitle`、`author`、`rating`(0.0–10.0，步长 0.5)、`publisher`、`publish_date`(YYYY-MM-DD)、`isbn`、`format`(`EPUB`|`TXT`|`PDF`|`MD`)、`read_status`(`UNREAD`|`READING`|`READ`|`SHELVED`)、`tags_json`(JSON 字符串数组)、`category_id`(FK SET NULL)、`series_id`(FK SET NULL)、`series_order`(正整数)、`summary`、`file_path`、`file_size`、`cover_path`、`cover_source`(`UPLOAD`|`EPUB`|`GENERATED`)、`visibility`(`PUBLIC`|`RESTRICTED`|`PRIVATE`)、`uploaded_by`(FK SET NULL)、`created_at`、`updated_at`
- `book_user_access`：`book_id`(FK CASCADE)、`user_id`(FK CASCADE)、`granted_at`，联合主键 `(book_id, user_id)`
- `shelf_items`：`id`、`user_id`(FK CASCADE)、`book_id`(FK CASCADE)、`status`(`WANT_TO_READ`|`READING`|`FINISHED`|`DROPPED`)、`added_at`、`updated_at`，联合唯一 `(user_id, book_id)`
- `reading_progress`：`id`、`user_id`(FK CASCADE)、`book_id`(FK CASCADE)、`progress_percent`(0–100)、`location_json`(含 `chapterIndex`、`chapterId`、`pageNumber`、`totalPages`、`scrollRatio`、`lastChapterTitle`)、`last_read_at`，联合唯一 `(user_id`, `book_id)`
- `reading_notes`：`id`、`user_id`(FK CASCADE)、`book_id`(FK CASCADE)、`type`(`BOOKMARK`|`HIGHLIGHT`|`NOTE`)、`location_json`、`selected_text`、`content`、`color`(`YELLOW`|`GREEN`|`BLUE`|`PINK`)、`created_at`、`updated_at`

### [S2.4] 电子书格式解析、上传与在线阅读器
- **上传与元数据提取（管理端）**：
  - 支持上传 `.epub`、`.txt`、`.pdf`、`.md` 文件，按扩展名自动识别格式并允许管理员校对。
  - 上传 EPUB 时自动解析 `META-INF/container.xml` 与 OPF 文件，提取书名、作者、简介、出版社、出版日期、ISBN 与内嵌封面图（如上传时表单对应字段留空则自动回填，同时允许上传自定义封面覆盖）。
- **在线阅读器（`/read/[id]`）**：
  - **EPUB**：服务端读取并缓存解析结果（标题、元数据、目录树与净化后的章节 HTML 列表及内嵌图片），客户端支持章节切换、目录抽屉跳转、上一章/下一章、阅读位置按 `chapterIndex` 与 `scrollRatio` 自动恢复。
  - **TXT**：服务端按常见中英文章节正则（`第[一二三四五六七八九十百千0-9]+[章回节卷]`、`Chapter X` 等）自动切分章节并生成目录，支持无章节短文兜底，按章与滚动比例续读。
  - **Markdown**：服务端使用 `marked`（`gfm: true`）渲染并采用与 EPUB 同级别的 DOM 白名单清洗（移除脚本、iframe、object、危险协议链接与事件属性，保留标准排版与表格标签），提取 H1/H2 标题作为快捷目录，支持按标题与滚动比例续读。
  - **PDF**：通过鉴权接口拉取二进制数据，使用 `pdfjs-dist` 逐页高清渲染至 `<canvas>`，提供页码跳转、上一页/下一页、缩放控制，并按页码自动记录与恢复进度。
- **阅读体验增强**：
  - 字号调节（14px–26px）、行距调节（1.5–2.4）、三套阅读主题（`light` 日间 / `sepia` 护眼 / `dark` 夜间），偏好保存在 `localStorage`。
  - 进度自动保存（防抖写入 `reading_progress`），同时自动更新或联动个人书架状态（加入书架中的 `WANT_TO_READ` 自动转为 `READING`）。
  - 书签与划线笔记：支持在阅读页快速添加书签、摘录划线并填写批注，支持修改颜色与删除，可在 `/notes` 个人笔记中心按书筛选并一键跳回对应章节或页码。

### [S2.5] 管理端与客户端交互界面
- **管理后台（`/admin/**`）**：
  - 共享侧边栏导航（仪表盘、书籍管理、分类目录、丛书管理、用户与权限）与顶部返回客户端链接。
  - 仪表盘展示总书籍、总用户、丛书、分类、书架收藏、阅读中数量，以及格式/可见性分布和最近上架书目。
  - 书籍管理支持多条件检索筛选、新建/编辑弹窗（含文件上传、封面上传、标签编辑、分类/丛书卷序选择、完整元数据、三态可见性）、书籍级权限快捷面板及删除确认。
  - 分类管理支持树形层级展示、新建顶级/子分类、编辑与防环父级切换、排序、删除。
  - 丛书管理支持新建/编辑/删除丛书、封面上传、丛书卷册列表编排（调整卷序、从丛书添加/移出书籍）。
  - 用户管理支持新建/编辑用户、切换启用状态、重置密码、删除用户，以及「分配书籍权限」全屏弹窗（按分类/丛书/关键词筛选、批量勾选/取消指定书籍可见性）。
- **阅读客户端（`/`）**：
  - 顶部导航栏支持首页、书库、丛书、我的书架、我的笔记、管理后台（仅管理员可见）与当前用户/登出。
  - 首页提供「继续阅读」「最近上新」「高分推荐」「丛书专区」四大区块。
  - 书库页展示书目卡片（封面、标题、作者、出版时间、出版社、评分、格式与丛书徽章）及多维筛选器（关键词、分类树、丛书、标签、格式、最低评分、排序方式）。
  - 书籍详情页呈现全部元信息、所属丛书各卷跳转、加入/管理书架、开始/继续阅读以及本书笔记。
  - 丛书列表与详情页展示丛书封面、简介、总卷数、个人阅读进度与按卷序排列的书目。
  - 书架管理页支持按状态筛选（全部/想读/在读/已读/搁置）、进度条展示、状态切换、快速续读与移出书架。

### [S2.6] 演示数据与自动化验证边界
- **演示种子数据（`scripts/seed.ts`）**：
  - 账号：`admin / admin123`（管理员）、`reader1 / reader123`（读者1）、`reader2 / reader123`（读者2）。
  - 多级分类树（如：文学小说 -> 科幻小说 / 悬疑推理；计算机科学 -> 系统架构 / 前端工程；人文社科 -> 历史传记）。
  - 2 套丛书（如《三体典藏系列》《计算机系统精讲》）及 8 本包含真实可读内容的书籍，完整覆盖 **EPUB（含内嵌封面与多章节）、TXT（多章节）、PDF（真实多页文档）、Markdown** 四种格式，并配置 `PUBLIC`、`RESTRICTED`（分别授权 `reader1` 与 `reader2`）与 `PRIVATE` 三类可见性。
  - 预置 `reader1` 的书架、阅读进度和书签笔记，确保首次启动即可完整体验全部功能。
- **验证策略**：
  - 单元与集成测试（`vitest`）：覆盖认证、权限判定、分类防环、EPUB/TXT/MD/PDF 解析器、核心 REST API 权限拦截与 CRUD。
  - 静态检查与构建：`npm run typecheck` 与 `npm run build`。
  - Playwright 端到端测试：真实启动应用，验证管理端全流程、客户端全流程、跨用户权限隔离（`reader1` 与 `reader2` 看到的书目严格符合授权）、四种格式阅读器与进度/笔记/书架持久化。

### [S2.7] 双模式电子书导入（单本书籍导入 + 本地目录扫描）
- **单本书籍导入**：管理端「新建书籍 → 单本上传」选择单个 `.epub`/`.txt`/`.pdf`/`.md` 文件后，立即调用 `POST /api/admin/books/parse-preview` 读取书籍自带信息（书名、作者、出版社、出版日期、ISBN、简介与内嵌封面提示）并回填到可编辑表单，管理员可自由修改任意字段后保存；留空字段由服务端兜底提取，并记录 `file_hash` 与 `file_fingerprint` 用于防重。
- **本地目录扫描（服务端目录路径）**：提供 `POST /api/admin/books/scan-directory` 与 `POST /api/admin/books/import-directory`（仅管理员）。
  - 输入本地目录路径与递归子目录开关，安全遍历（跳过符号链接、隐藏/系统目录，限制最大深度 5 与单次 500 项），基于 `file_fingerprint`（大小 + 首尾 64KB SHA-256）快速防重、匹配同目录封面并采用轻量 OPF/快速 PDF 解析预览，只读扫描不改动原文件。
  - 批量导入支持勾选候选书籍、统一设置默认分类、丛书、标签与三态可见性（含勾选授权读者），并支持「按子目录名称自动映射/创建分类」。
- **本地目录扫描（浏览器文件夹上传）**：管理端「目录扫描 → 扫描本地文件夹上传」支持选择或直接拖拽整个本地文件夹，自动发现 `.epub`/`.txt`/`.pdf`/`.md` 及同目录封面图，预览勾选后经 `POST /api/books/batch-upload` 批量上传入库并跳过重复文件。

### [S2.8] MOBI 格式支持
- 在既有 `EPUB / TXT / PDF / MD` 基础上新增 `MOBI` 格式（`.mobi`），兼容已有 SQLite `books` 表 `CHECK` 约束增量迁移。
- 支持未加密标准 PalmDB `BOOKMOBI` 文件：读取 PalmDOC/MOBI/EXTH 元数据（书名、作者、出版社、出版日期、ISBN、简介）、自动提取内嵌封面图（JPEG/PNG/GIF/WebP），支持快速只读文件头预览（大体积 MOBI 扫描时无需全量解压文本）。
- 在线阅读支持 PalmDOC（LZ77）与未压缩 MOBI 正文解压、内嵌图片 `recindex` 解析与安全 DOM 清洗，按 `<mbp:pagebreak/>` / 章节标题自动分章与目录跳转；对含 DRM 加密或不支持压缩算法（如 HUFF/CDIC）的 `.mobi` 明确报错不崩溃。
- 单本上传、单本即时解析编辑、服务端/浏览器目录扫描、筛选徽章与在线阅读器全链路支持 `MOBI`。

## [S3] Out of Scope
- 外部对象存储（S3/OSS）与 CDN 分发。
- 第三方社交登录（OAuth/OIDC）与公开自助注册（首版由管理员创建与管理用户）。
- 电子书 DRM 版权加密、在线转码编辑或 AI 问答摘要。
- 移动端原生 App（通过响应式 Web 布局兼容小屏阅读）。

## Tasks
- [x] T1: 初始化 Next.js + TypeScript + Tailwind + SQLite（`node:sqlite`）+ Vitest + Playwright 工程底座及 PDF worker 资源准备 — acceptance: 依赖安装完成，`npm run typecheck` 通过，数据库初始化脚本可建表并通过单测验证 (covers: S2.1, S2.3)
- [x] T2: 实现用户认证、会话管理与三态书籍可见性权限服务及鉴权 API — acceptance: 登录/登出/当前用户/管理员用户 CRUD 接口可用，单测验证 `PUBLIC`/`RESTRICTED`/`PRIVATE` 权限边界与 `USER` 越权拦截 (depends: T1) (covers: S2.2)
- [x] T3: 实现电子书格式解析器（EPUB 元数据/封面/章节与目录、TXT 智能分章、Markdown、PDF）及种子演示脚本 — acceptance: 上传与种子脚本可生成 8 本含真实内容的 EPUB/TXT/PDF/MD 书籍，单测验证四类解析器输出正确元数据、目录与内容 (depends: T1) (covers: S2.4, S2.6)
- [x] T4: 实现分类目录（树形防环）、丛书管理、书籍管理（含文件/封面上传与双向授权）及客户端数据（书架/进度/笔记）全套 REST API — acceptance: 全部 `/api/**` 接口与服务端权限隔离通过集成测试，未授权用户无法读取、下载或操作受限书籍 (depends: T2, T3) (covers: S2.2, S2.3, S2.4, S2.5)
- [x] T5: 构建管理端完整界面（仪表盘、书籍与按书授权、多级分类树、丛书卷册编排、用户与按用户批量分配权限） — acceptance: 管理员可登录后台完成全部书籍元数据编辑、上传、分类/丛书维护与书/用户双向可见性授权操作 (depends: T4) (covers: S2.5)
- [x] T6: 构建客户端阅读门户与沉浸式多格式在线阅读器（首页、书库检索筛选、书籍详情、丛书专区、书架管理、笔记中心、EPUB/TXT/MD/PDF 阅读器） — acceptance: 读者登录后仅可见获授权书目，可检索浏览、加入与管理书架、在四类格式阅读器中切换主题字号/目录并持久化阅读进度与书签笔记 (depends: T4) (covers: S2.4, S2.5)
- [x] T7: 执行全量验证（单元测试、类型检查、生产构建、Playwright 端到端自动化验证含权限隔离与四格式阅读器）并完成独立评审与缺陷修复 — acceptance: 所有测试、构建与 Playwright E2E 全流程通过，无阻塞缺陷 (depends: T5, T6) (covers: S2.1–S2.6)
- [x] T8: 修复真实 PDF 畸形元数据解析容错，并实现「单本上传 + 目录扫描」（服务端目录扫描与浏览器本地文件夹扫描）双模式导入能力及全量验证 — acceptance: 畸形 PDF 日期上传成功；管理端可完成单本上传、服务端目录扫描预览去重与批量导入、浏览器本地文件夹扫描批量上传，并通过单测与 Playwright E2E 验证 (covers: S2.4, S2.7)
- [x] T9: 新增 `.mobi` 格式全链路支持（EXTH 元数据/封面快速解析、PalmDOC 解压分章在线阅读、单本上传与目录扫描、旧库约束自动迁移）并完成单测、真实书库只读验证与 E2E — acceptance: 现有数据库平滑迁移支持 `MOBI`；单本上传可读取编辑 `.mobi` 自带信息与封面；目录扫描识别并导入 `.mobi`；客户端可在线阅读 `.mobi` 章节正文与目录；DRM 文件明确报错 (covers: S2.3, S2.4, S2.7, S2.8)

## Journey log
- **T1 存储驱动切换（2026-12-19）**：在 Windows + Node 24.14/24.22 环境下，`better-sqlite3`（11.x/13.x）缺少 Node 24 ABI 137 预编译二进制，本机亦无 Visual Studio C++ 工具链用于 `node-gyp` 源码编译。改为直接使用 Node 24 内置 `node:sqlite`（`DatabaseSync`）配合显式 DDL 迁移与类型安全 SQL 仓储层，零原生编译依赖且测试与运行完全稳定。
- **T7 独立评审安全加固（2026-12-19）**：独立代码评审检出 Markdown 正则清洗 XSS 绕过、`.svg` 封面上传 XSS 及权限撤销后笔记/书架未二次鉴权 3 项 Critical 缺陷；改用 `@xmldom/xmldom` DOM 白名单清洗（含空标签 XML 兼容规范化）、强制光栅封面格式白名单，并在笔记列表/编辑与书架更新/删除补齐 `canUserAccessBookById` 强校验，补齐全套回归测试后复审通过。
- **T8 真实书库只读实测与性能/兼容性优化（2026-12-20）**：在用户真实多格式书库 `Z:\小说\localStore`（210 本支持格式，约 5.57GB）上进行纯只读实测：改用文件大小+首尾 64KB 快速指纹 `file_fingerprint`、轻量 `parseEpubMetadataOnly`、快速 PDF 结构与 `/ObjStm` 容错提取，并清理 OPF 前导空白，将全库扫描从超时降至 14.1 秒且成功解析 208/210 本（仅 2 本原文件压缩包已损坏），全程不修改源目录。
