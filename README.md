# 墨卷书阁（Ebook System）

面向团队与读者的全栈电子书阅读与管理系统：管理端负责书籍入库、元数据维护与细粒度权限控制，阅读客户端提供书库浏览、个人书架与六格式沉浸式在线阅读。

- 仓库地址：https://github.com/SFFI/ebook-system
- 当前版本：v1.0.0

## 功能特性

### 管理后台（`/admin`）

- **运营仪表盘**：总书籍、总用户、丛书、分类、书架收藏、阅读中数量，以及格式/可见性分布与最近上架书目。
- **双模式书籍导入**：
  - 单本书籍导入：选择文件后即时解析并回填书名、作者、出版社、出版日期、ISBN、简介与内嵌封面提示，支持校对修改与更换文件重填；
  - 本地目录扫描导入：服务端目录只读扫描预览、自动去重、按子目录归类与批量权限分配，支持浏览器本地文件夹/拖拽批量上传，默认扫描目录可持久化配置（默认 `/library/localStore`）。
- **书籍元数据管理**：完整元数据编辑（标题、作者、评分、出版社、出版日期、ISBN、标签、简介等）、光栅封面上传、分类与丛书卷序绑定；支持从微信读书、豆瓣检索并一键回填基础信息与封面。
- **三态可见性与细粒度授权**：`PUBLIC`（公开）、`RESTRICTED`（指定用户）、`PRIVATE`（仅管理员）；提供按书授权与按用户批量分配书籍权限的双向入口。
- **分类与丛书**：多级防环分类树目录；丛书管理与卷册编排（调整卷序、从丛书添加/移出书籍）。
- **用户与账号**：新建、编辑、启用/禁用、重置密码、删除账号，以及角色权限管理。

### 阅读客户端

- **首页**（`/`）：继续阅读、最近上新、高分推荐、丛书专区。
- **书库**（`/books`）：书目卡片列表与多维筛选（关键词、分类树、丛书、标签、格式、最低评分、排序方式）。
- **书籍详情**（`/books/[id]`）：完整元信息、丛书卷序跳转、加入/管理书架、开始/继续阅读；私有书籍封面右下角展示「私有」标签。
- **丛书**（`/series`、`/series/[id]`）：丛书封面、简介、总卷数、个人阅读进度与按卷序排列的卷册。
- **我的书架**（`/shelf`）：想读 / 在读 / 已读 / 搁置状态管理，联动阅读进度。
- **我的笔记**（`/notes`）：书签、划线摘录与四色批注，按书筛选并一键跳回对应章节或页码。
- **免登录公开阅读**：首页、公开书库、公开丛书与公开书籍支持访客直接浏览阅读；个人区块（书架、进度、笔记）在访客模式下隐藏；全部书籍链接使用 UUID，拒绝顺序数字 ID 枚举探测。

### 在线阅读器（`/read/[id]`）

支持 **EPUB / TXT / Markdown / PDF / MOBI / AZW3** 六种格式：

| 格式 | 能力 |
| --- | --- |
| EPUB | 目录抽屉跳转、章节切换、净化 HTML 渲染、按章节与滚动比例续读 |
| TXT | 中英文正则自动章节切分、目录懒加载、章节内搜索 |
| Markdown | GFM 渲染 + 严格 DOM 白名单清洗、标题目录 |
| PDF | `pdfjs-dist` 逐页高清 Canvas 渲染、页码跳转、缩放、进度持久化；内置 CMap 与标准字体资源，中文 CID 字体正常显示 |
| MOBI | PalmDOC LZ77/未压缩解压、EXTH 元数据/封面/内嵌图片解析、DRM 拦截 |
| AZW3 (KF8) | KF8 容器解析、`FDST` 裁剪、`kindle:embed:` 图片解析、多章节切分 |

阅读体验增强：

- 整页锁定视口高度（`100dvh`），滚动 / 翻页双模式（CSS 多栏动态分页，支持按钮、键盘 `← / →`、点击左右边缘翻页）；
- 字号（14–26px）、行距（1.5–2.4）、三套阅读主题（日间 / 护眼 / 夜间），偏好持久化；
- 阅读进度自动保存与续读，自动联动书架状态；
- 阅读页内快速添加书签、划线与笔记。

### 分享链接

- 公开书籍：直接分享 `/read/[publicId]`，免登录可读；
- 个人 / 受限书籍：生成高熵 `share_token` 链接（`/read/[publicId]?share=<token>`），被分享者登录或注册后自动校验令牌、授予可见权限并加入书架；
- 支持随时重置令牌使旧分享链接立即失效。

### 安全与健壮性

- `scryptSync` 密码哈希 + 随机盐 + 定时安全比较；`HttpOnly` / `SameSite=Lax` 会话 Cookie（有效期 7 天），禁用账号后会话即时失效；
- 三态可见性在列表、详情、正文、HTTP Range 文件流、书架、进度与笔记全链路强校验，权限撤销后即时拦截；
- EPUB、Markdown、MOBI、AZW3 均采用严格 DOM 白名单清洗阻断 XSS；
- PDF 解析支持畸形日期、压缩 `/ObjStm`、UTF-16BE 容错与快速结构校验；
- 书籍文件统一经鉴权接口下发，杜绝未授权直链下载；
- 数据库启动时自动平滑迁移旧表约束与索引。

## 技术栈

- **框架**：Next.js 15（App Router）+ React 19 + TypeScript + Tailwind CSS
- **数据库**：Node.js 24+ 原生 `node:sqlite`（`DatabaseSync`），类型安全 SQL 仓储层与显式 DDL 迁移
- **解析**：EPUB（JSZip + XML）、PDF（`pdfjs-dist` + `pdf-lib`）、MOBI/AZW3（自研 PalmDOC/KF8 解析）、TXT/Markdown（自研章节切分 + `marked`）
- **测试**：Vitest 单元测试 + Playwright 端到端测试
- **部署**：Docker（多阶段构建，详见 `Dockerfile`）

## 快速开始

### 环境要求

- Node.js 24 及以上（依赖原生 `node:sqlite`）
- npm 10+

### 安装与开发

```bash
# 安装依赖（postinstall 自动复制 PDF.js worker、CMap 与标准字体到 public/pdfjs/）
npm install

# 启动开发服务器（默认 http://127.0.0.1:3000）
npm run dev

# 重置并写入演示数据（3 用户、分类、丛书、多格式演示书等）
npm run db:seed -- --reset
```

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 启动开发服务器 |
| `npm run build` | 生产构建 |
| `npm start` | 启动生产服务器 |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm run test` | 运行 Vitest 单元测试 |
| `npm run test:e2e` | 运行 Playwright 端到端测试 |
| `npm run db:seed -- --reset` | 重置数据库并写入演示数据 |

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DATABASE_PATH` | `data/ebook.db` | SQLite 数据库文件路径 |

## Docker 部署

```bash
# 构建镜像
docker build -t ebook-system .

# 运行（首次启动自动初始化演示数据库；挂载 data 持久化）
docker run -d -p 8080:8080 \
  -v ebook-data:/app/data \
  -v ebook-covers:/app/public/uploads/covers \
  ebook-system
```

容器内默认监听 `8080` 端口，数据库路径为 `/app/data/ebook.db`；原始书籍文件与封面通过挂载卷持久化。

## 项目结构

```
.
├── app/                  # Next.js App Router 页面与 API 路由
├── components/           # 管理端、客户端、阅读器等 UI 组件
├── lib/                  # 数据层、解析器、权限、认证等核心逻辑
│   ├── db/               # SQLite schema、迁移与仓储
│   └── parsers/          # EPUB / TXT / MD / PDF / MOBI / AZW3 解析
├── scripts/              # 种子数据、PDF 资源复制等脚本
├── tests/                # Vitest 单元测试与 Playwright E2E 测试
├── docs/compose/spec/    # 功能规格与交付文档
├── data/                 # 运行期数据库与书籍文件（不入库）
└── public/               # 静态资源与上传封面（生成物不入库）
```

## 测试

```bash
npm run typecheck   # 类型检查
npm run test        # 单元测试（数据库、权限矩阵、六格式解析、XSS/DRM 拦截等）
npm run test:e2e    # 端到端测试（管理端全流程、权限隔离、访客阅读、多格式阅读器）
```

## 版本与变更

版本变更记录见 [CHANGELOG.md](./CHANGELOG.md)；最新正式版本见 [Releases](https://github.com/SFFI/ebook-system/releases)。
