---
feature: reader-sharing-metadata-enhancements
status: delivered
updated: 2026-12-21
source: feat/ebook-system
---

# 电子书系统 5 项功能增强（AZW3 / 分享链接 / 默认扫描目录 / 微信读书与豆瓣元数据 / 固定高度与翻页阅读器）

## Report

**What was built** —
1. **AZW3（KF8）格式阅读**：扩展 `BookFormat`、SQLite 表无损迁移、上传/扫描导入/解析预览与阅读器，原生支持 KF8 尾随 `extraRecordData` 剥离、`FDST` Flow 0/1 裁剪、Kindle Base32 `kindle:embed:` 图片解析、EXTH 元数据与封面提取及多章节切分。
2. **书籍分享链接**：公开书直接分享 `/read/[publicId]` 免登录可读；个人/受限书籍生成高熵 `share_token` 链接（`/read/[publicId]?share=<token>`），被分享者未登录时引导登录/注册并保留回跳，登录后自动校验令牌新增可见权限并入架，支持随时重置令牌使旧链接失效。
3. **服务器扫描默认目录**：新增 `app_settings` 配置表与 `/api/admin/settings`，默认自动填充 `/library/localStore`，管理员可在目录扫描面板修改并持久化保存。
4. **微信读书 / 豆瓣书籍基础信息拉取**：集成微信读书与豆瓣读书公开检索及详情解析，支持防 SSRF 白名单与流式 5MB 上限的远程封面拉取，已同时接入管理端书籍编辑与读者端书架上传弹窗。
5. **阅读器固定视口高度与翻页模式**：通过 `100dvh` 锁定阅读器整页高度并禁用外层滚动，新增滚动/翻页双模式切换（持久化偏好），采用 CSS 多栏按当前视口、字号与行距动态分页，支持按钮、键盘 `← / →`、点击左右边缘翻页、跨章衔接与实时进度同步。

**Verification** — `npm.cmd run typecheck`（PASS，0 错误）、`npm.cmd run test`（PASS，8 文件 / 40 项通过）、干净 `npm.cmd run build`（PASS，Next.js 15.5.31 构建成功）、`npm.cmd run test:e2e`（PASS，8 项 Playwright 端到端测试通过，覆盖默认扫描目录预填、私有书分享自动授权、固定视口高度与翻页切换）、`npm.cmd run db:seed -- --reset`（PASS）。独立审查复审全部通过（Spec compliance / Correctness / Codebase consistency 均为 PASS）。

## [S1] Problem
系统需要补齐 5 项实际使用中的关键能力：
1. 缺少 `.azw3`（KF8）格式的上传、扫描导入与在线阅读支持。
2. 缺少书籍链接分享能力：公开书可免登录分享，个人私有书需要通过安全分享链接在被分享者登录后自动授予可见权限。
3. 服务器目录扫描每次都需要手动输入路径，缺少默认目录 `/library/localStore` 及可持久化修改能力。
4. 缺少通过微信读书与豆瓣检索并回填书籍基础信息（书名、作者、出版社、出版日期、ISBN、评分、简介、封面）的入口。
5. 在线阅读器未锁定整页视口高度，且缺少类似实体书的固定视口翻页模式。

## [S2] Design

### [S2.1] 原生 AZW3（KF8）格式支持
- 扩展 `BookFormat` 与数据库 `books.format` 约束为 `('EPUB', 'TXT', 'PDF', 'MD', 'MOBI', 'AZW3')`，`lib/db/index.ts` 保留旧库无损表重建迁移逻辑。
- `lib/storage.ts`、`lib/import-scanner.ts`、管理端与书架上传/解析预览接口与表单组件全面识别 `.azw3` 文件（含格式徽标与过滤选项）。
- 扩展 `lib/parsers/mobi.ts` 原生支持 KF8/AZW3 容器：
  - 解析 Record 0 的 `fileVersion`（6/8）、`fdstIndex`、`extraRecordDataFlags` 与 EXTH 元数据/封面（含 EXTH 201/129）。
  - 在解压前剥离 KF8 文本记录尾部的变长 `extraRecordData`（若有），避免损坏 PalmDOC 正文。
  - 按 `<mbp:pagebreak/>`、AZW3 分章注释（如 `<!-- split -->` / `part\d+\.html`）及 `<h1>`/`<h2>` 标题与超长段落分片切分章节，并安全解析内嵌图片与 `kindle:embed:` 图片引用，同时保持全量 XSS 清洗。

### [S2.2] 书籍分享链接与登录自动授权可见
- 在 `books` 表新增 `share_token TEXT`（唯一索引，仅在非公开书籍首次生成分享链接时懒生成 32 位高熵随机 hex 令牌；公开书籍直接分享 `/read/${book.publicId}`，无需令牌即可免登录阅读）。
- 接口契约：
  - `GET /api/books/[id]/share`（需登录且对该书有访问权限）：返回 `{ isPublic, token, sharePath }`，对非公开书若无令牌则自动生成并持久化 `share_token`。
  - `POST /api/books/[id]/share`（需登录且有权限，管理员或上传/获授权读者可重置）：轮换新的 `share_token` 使旧分享链接失效。
  - `POST /api/books/share/claim`（需登录，Body: `{ publicId, token }`）：校验 `publicId` + `share_token` 匹配且该书非公开有效时，自动将当前登录用户加入 `book_user_access`（若原为 `PRIVATE` 则升级为 `RESTRICTED` 并保留原非管理员上传者），并返回 `{ granted, alreadyAccessible, book }`。
- 前端行为：
  - 在书籍详情页（[BookDetailClient.tsx](<D:/任务/ebook-system/.worktrees/ebook-system/components/client/BookDetailClient.tsx>)）与阅读器顶栏（[EbookReaderClient.tsx](<D:/任务/ebook-system/.worktrees/ebook-system/components/reader/EbookReaderClient.tsx>)）新增「分享」按钮与分享弹窗，支持一键复制完整分享链接（对 `PUBLIC` 书籍提示「公开链接，无需登录即可阅读」；对非公开书籍提示「个人/受限分享链接，对方登录后将自动获得可见权限」以及「重置链接」按钮）。
  - 被分享者打开 `/books/[publicId]?share=<token>` 或 `/read/[publicId]?share=<token>`：
    - 若已登录且尚无权限：页面/接口自动调用 `claim` 逻辑授予可见权限并直接进入阅读/详情，同时自动加入书架。
    - 若未登录且书籍非公开：展示「登录或注册后将自动获得此书阅读权限」页面，登录/注册回跳完整保留 `?share=<token>`。

### [S2.3] 服务器扫描默认目录持久化（默认 `/library/localStore`）
- 新增 `app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)` 表（在 `lib/db/schema.ts` 与 `lib/db/index.ts` 初始化，无需破坏性迁移）。
- 新增 `lib/settings.ts` 提供 `getServerScanDirectory()`（默认值 `"/library/localStore"`）与 `setServerScanDirectory(dirPath)`（校验非空且拒绝路径穿越，持久化到 `app_settings`）。
- 新增管理员配置接口 `GET /api/admin/settings` 与 `PATCH /api/admin/settings`（`requireApiAdmin`），允许管理员查询与更新默认扫描目录。
- 更新 `POST /api/admin/books/scan-directory`：若未传入 `dirPath` 则自动读取已保存的默认扫描目录；若传入 `saveAsDefault: true` 则在校验有效目录成功后自动持久化为默认目录。
- 在 `app/admin/books/page.tsx` 与 `DirectoryImportPanel.tsx` 中直接注入当前默认路径并自动预填；面板提供「设为默认目录」按钮，修改后一键保存并在下次打开时自动生效。

### [S2.4] 微信读书与豆瓣书籍基础信息拉取
- 新增 `lib/book-metadata.ts` 统一元数据检索与拉取模块（支持可注入 `fetcher` 便于离线单元测试）：
  - **微信读书**：调用 `https://weread.qq.com/web/search/global?keyword=<q>&maxIdx=0&count=10`，解析 `books[].bookInfo` 返回标准化 `ExternalBookMetadata`（含 `source: "weread"`、`externalId`、`title`、`author`、`publisher`、`publishDate`、`isbn`、`rating`（由 `newRating / 10` 换算并限制 0–10）、`ratingCount`、`summary`、`coverUrl`、`sourceUrl`）。
  - **豆瓣读书**：支持按关键词或豆瓣 URL/条目 ID 检索 `https://book.douban.com/j/subject_suggest?q=<q>`，并调用 `https://book.douban.com/subject/<id>/` 解析 JSON-LD、`#info`（出版社/出版年/ISBN/副标题）、评分、简介与高清封面图（提取内联为安全文本，防 XSS）；对 ISBN 尝试标准连字符格式兜底。
  - 所有外网请求设置 8 秒超时、标准浏览器请求头与明确降级错误提示。
- 新增接口：
  - `GET /api/metadata/search?source=all|weread|douban&q=<keyword>`（需登录用户或管理员均可调用，返回 `{ items, warnings }`）。
  - `POST /api/metadata/fetch-cover`（需登录用户或管理员调用，Body: `{ coverUrl }`，仅允许 `https:` 且域名白名单 `doubanio.com`、`weread.qq.com`、`myqcloud.com` 等可信图源，限制大小 <=5MB，防止 SSRF，下载保存为本地封面并返回 `{ coverUrl }`）。
- UI 集成：
  - 新增可复用组件 `components/MetadataLookupPanel.tsx`（支持切换「全部 / 豆瓣读书 / 微信读书」、输入书名/ISBN 或粘贴链接搜索、展示封面与书目信息、点击一键回填书名/作者/出版社/出版日期/ISBN/评分/简介/封面）。
  - 同时集成至**管理端新建/编辑书籍弹窗**（`BooksManagerClient.tsx`）与**读者端书架上传弹窗**（`ShelfManagerClient.tsx`）。

### [S2.5] 阅读器固定视口高度与翻页模式
- 固定页面高度：
  - 阅读器根节点锁定为 `h-[100dvh] max-h-[100dvh] overflow-hidden` 并标记 `.ebook-reader-viewport`，在 `app/globals.css` 中通过 `body:has(.ebook-reader-viewport)` 锁定整页 `overflow: hidden; height: 100dvh`，彻底消除外层页面滚动与视口跳动。
  - 主体阅读区使用固定高度容器，在滚动模式与翻页模式下均严格占满视口剩余高度。
- 新增「滚动 / 翻页」双模式切换（支持 TXT / EPUB / MOBI / AZW3 / MD，PDF 保持原生 Canvas 翻页）：
  - 通过 CSS 多栏布局（固定容器高度 + `column-width` + `column-gap`）将当前章节按实际渲染字体、字号、行距精确划分为水平页面，自动通过 `ResizeObserver` 与排版参数变化重算单章总页数。
  - 翻页模式交互：顶/底导航栏及左右悬浮/底部「上一页 / 下一页」按钮、键盘 `←` / `→` 键、点击正文左 1/3 与右 1/3 区域翻页（未选中文字时触发）；在章节首尾自动平滑跨章衔接。
  - 阅读进度按 `(chapterIndex + (pageIdx + 1) / chapterPageCount) / totalChapters * 100` 实时计算与自动保存。
  - 阅读模式偏好（`"scroll" | "page"`）随字号/行距/主题一并持久化至 `localStorage`。

## [S3] Out of Scope
- 不破解带 DRM 加密的 AZW3 / MOBI 文件（明确报错提示）。
- 不绕过豆瓣或微信读书的反爬验证，遇到远端限流/异常时给出明确提示并允许手动修改已解析字段。
- 不开放未登录用户调用元数据检索或分享令牌生成接口。

## Tasks
- [x] T1: 扩展 AZW3 格式支持（类型、DB 迁移、存储、MOBI/KF8 解析器、上传/扫描/预览路由） — acceptance: `.azw3` 可上传、扫描导入并解析元数据、封面与多章节正文，旧库无损迁移，单元测试通过 (covers: S2.1)
- [x] T2: 实现系统配置表与服务器扫描默认目录 `/library/localStore` — acceptance: 默认目录自动预填 `/library/localStore`，管理员可修改并持久化，单元测试通过 (covers: S2.3)
- [x] T3: 实现微信读书与豆瓣元数据检索、安全封面拉取接口及双端 UI 集成 — acceptance: 可检索微信读书/豆瓣并回填书籍元数据与安全封面，包含防 SSRF 校验与离线单元测试 (covers: S2.4)
- [x] T4: 实现书籍分享链接（公开书免登录 / 个人书登录自动新增可见） — acceptance: 公开书可免登录打开分享链接；个人书通过分享链接在对方登录后自动新增可见并进入阅读，支持重置令牌，单元测试通过 (covers: S2.2)
- [x] T5: 实现阅读器固定视口高度与双模式（滚动/翻页）阅读体验 — acceptance: 阅读器严格固定视口高度无整页滚动，支持滚动/翻页切换、按字号行距动态分页、按钮/键盘/点击翻页与进度同步 (covers: S2.5)
- [x] T6: 全量验证、独立代码审查与线上部署 — acceptance: `typecheck`、`test`、`build`、`test:e2e` 全部通过，独立审查复审 PASS，并同步更新至 `192.168.10.197:8090` (depends: T1, T2, T3, T4, T5)

## Journey log
- KF8/AZW3 binary headers store MOBI fields at `r0_offset = 16 + mobi_offset` (PalmDoc header prefix is 16 bytes), and `FDST` Flow 0 byte range is `(start @ 12, end @ 16)` after the 12-byte FDST header. Synthetic parser fixtures must populate both Flow 0 HTML and Flow 1 CSS (`textRecordCount = 2`) so flow-trimming code paths are genuinely exercised.
