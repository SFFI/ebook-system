import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function loginAs(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 15000,
  });
}

async function logout(page: Page) {
  const logoutBtn = page.getByRole("button", { name: "退出登录" });
  if (!(await logoutBtn.isVisible().catch(() => false))) {
    await page.goto("/");
  }
  await logoutBtn.click();
  await page.waitForURL(/\/login/, { timeout: 15000 });
}

test.describe.serial("Ebook Reading & Management System E2E", () => {
  test("1. Auth redirect, invalid password guard, and admin dashboard", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);

    // Wrong password shows error
    await page.locator('input[name="username"]').fill("admin");
    await page.locator('input[name="password"]').fill("wrongpass");
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page.getByText("用户名或密码错误")).toBeVisible();

    // Valid admin login
    await page.locator('input[name="password"]').fill("admin123");
    await page.getByRole("button", { name: "登录" }).click();
    await page.waitForURL((url) => url.pathname === "/");

    const navAdminLink = page
      .getByRole("navigation", { name: "主导航" })
      .getByRole("link", { name: "管理后台" });
    await expect(navAdminLink).toBeVisible();
    await navAdminLink.click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByText("运营数据总览")).toBeVisible();
    await expect(page.getByText("总书籍数")).toBeVisible();
    await expect(page.getByText("公开可见").first()).toBeVisible();
    await expect(page.getByText("指定用户").first()).toBeVisible();
    await expect(page.getByText("仅管理员").first()).toBeVisible();
  });

  test("2. Admin category tree, series volume management, book upload & bidirectional ACL", async ({
    page,
  }) => {
    await loginAs(page, "admin", "admin123");

    // Categories: verify tree & create + delete a test category
    await page.goto("/admin/categories");
    await expect(page.getByText("文学小说")).toBeVisible();
    await expect(page.getByText("科幻小说")).toBeVisible();
    await expect(page.getByText("计算机科学")).toBeVisible();

    await page.getByRole("button", { name: "新建顶级分类" }).click();
    const catDialog = page.getByRole("dialog");
    await catDialog.locator("#cat-name").fill("E2E 测试分类");
    await catDialog.getByRole("button", { name: "保存分类" }).click();
    await expect(page.getByText("E2E 测试分类").first()).toBeVisible();

    // Series: verify seeded series & open volume manager
    await page.goto("/admin/series");
    await expect(page.getByText("三体典藏系列").first()).toBeVisible();
    await expect(page.getByText("计算机系统精讲").first()).toBeVisible();
    await page.getByRole("button", { name: "管理卷册" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByText(/第1卷|第 1 卷/).first()).toBeVisible();

    // Users: open per-user book access assignment modal for reader2
    await page.goto("/admin/users");
    await expect(page.getByText("林墨轩").first()).toBeVisible();
    await expect(page.getByText("苏晚晴").first()).toBeVisible();

    await page.getByRole("button", { name: "分配书籍权限：苏晚晴" }).click();
    const accessDialog = page.getByRole("dialog");
    await expect(accessDialog).toBeVisible();
    await expect(accessDialog.getByText("星海孤航：远岸档案").first()).toBeVisible();
    await accessDialog.getByRole("button", { name: "关闭权限分配弹窗" }).click();

    // Books: upload a brand-new Markdown book with full metadata & RESTRICTED visibility for reader1 only
    await page.goto("/admin/books");
    await expect(page.getByText("内部策划案：2027科幻出版路线图").first()).toBeVisible();
    await expect(page.getByText("三体典藏系列").first()).toBeVisible();

    await page.getByRole("button", { name: "新建书籍" }).click();
    const bookDialog = page.getByRole("dialog");
    await expect(bookDialog).toBeVisible();

    const tmpMdPath = path.join(os.tmpdir(), "e2e-exclusive-guide.md");
    fs.writeFileSync(
      tmpMdPath,
      "# E2E 专属密卷\n\n## 核心策略\n本章节仅对读者一开放验证权限控制。\n\n## 结语\n权限边界测试完成。\n",
      "utf8"
    );

    await bookDialog.locator('input[type="file"]').first().setInputFiles(tmpMdPath);
    await bookDialog.locator("#book-title").fill("E2E 专属密卷");
    await bookDialog.locator("#book-author").fill("权限测试官");
    await bookDialog.locator("#book-publisher").fill("墨卷测试出版社");
    await bookDialog.locator("#book-publish-date").fill("2025-05-01");
    await bookDialog.locator("#book-isbn").fill("9787000009999");
    await bookDialog.locator("#book-rating").fill("9.4");
    await bookDialog.locator("#book-tags").fill("E2E, 权限隔离");

    // Select RESTRICTED visibility and check reader1 (林墨轩)
    await bookDialog.locator('input[name="book-visibility"][value="RESTRICTED"]').check();
    await bookDialog.getByLabel(/林墨轩/).check();

    await bookDialog.getByRole("button", { name: "保存书籍" }).click();
    await expect(bookDialog).toHaveCount(0, { timeout: 15000 });
    const createdRow = page.locator("tbody tr", { hasText: "E2E 专属密卷" });
    await expect(createdRow).toBeVisible({ timeout: 15000 });
    await expect(createdRow.getByText("指定用户 (1人)")).toBeVisible();

    fs.rmSync(tmpMdPath, { force: true });

    // Single-book import UI test: replacing uploaded file must clear previous book's metadata
    const tmpReplaceA = path.join(os.tmpdir(), "e2e-book-a.md");
    const tmpReplaceB = path.join(os.tmpdir(), "第二本书.txt");
    fs.writeFileSync(tmpReplaceA, "# 第一本书\n\n第一本简介。\n", "utf8");
    fs.writeFileSync(tmpReplaceB, "第一章 新起点\n第二本书正文。\n", "utf8");

    await page.getByRole("button", { name: "新建书籍" }).click();
    const replaceDialog = page.getByRole("dialog");
    await replaceDialog.locator("#book-file-input").setInputFiles(tmpReplaceA);
    await expect(replaceDialog.locator("#book-title")).toHaveValue("第一本书", {
      timeout: 15000,
    });
    await replaceDialog.locator("#book-author").fill("旧作者");
    await replaceDialog.locator("#book-publisher").fill("旧出版社");
    await replaceDialog.locator("#book-isbn").fill("9787000001111");

    // Replace with Book B and verify previous book's metadata is wiped cleanly
    await replaceDialog.locator("#book-file-input").setInputFiles(tmpReplaceB);
    await expect(replaceDialog.locator("#book-title")).toHaveValue("第二本书", {
      timeout: 15000,
    });
    await expect(replaceDialog.locator("#book-author")).toHaveValue("");
    await expect(replaceDialog.locator("#book-publisher")).toHaveValue("");
    await expect(replaceDialog.locator("#book-isbn")).toHaveValue("");
    await replaceDialog.getByRole("button", { name: "取消" }).click();

    fs.rmSync(tmpReplaceA, { force: true });
    fs.rmSync(tmpReplaceB, { force: true });

    // Directory scan import UI test (server directory scan + batch ACL)
    const tmpScanDir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-scan-dir-"));
    fs.mkdirSync(path.join(tmpScanDir, "扫描测试分类"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpScanDir, "扫描测试分类", "目录扫描专属书.md"),
      "# 目录扫描专属书\n\n## 章节一\n通过目录扫描批量入库的受限书籍。\n",
      "utf8"
    );

    await page.getByRole("button", { name: "目录扫描导入" }).click();
    await expect(page.getByRole("tab", { name: "目录扫描" })).toBeVisible();
    await page.locator("#scan-server-dir-path").fill(tmpScanDir);
    await page.getByRole("button", { name: "开始扫描" }).click();
    await expect(page.getByText("目录扫描专属书").first()).toBeVisible({ timeout: 15000 });

    await page.locator('input[name="batch-book-visibility"][value="RESTRICTED"]').check();
    await page.getByRole("dialog").getByLabel(/林墨轩/).check();
    await page.getByRole("button", { name: /批量导入所选/ }).click();
    await expect(page.getByText(/批量导入完成：成功 1 本/)).toBeVisible({ timeout: 15000 });
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "关闭", exact: true })
      .click();
    await expect(
      page.locator("tbody tr", { hasText: "目录扫描专属书" })
    ).toBeVisible({ timeout: 15000 });

    fs.rmSync(tmpScanDir, { recursive: true, force: true });
    await logout(page);
  });

  test("3. Strict cross-user permission isolation between reader1 and reader2", async ({
    page,
  }) => {
    // Login as reader1
    await loginAs(page, "reader1", "reader123");
    await expect(page.getByRole("link", { name: "管理后台" })).toHaveCount(0);

    await page.goto("/books");
    await expect(page.getByText("边缘信标：深空调查手记").first()).toBeVisible();
    await expect(page.getByText("现代前端工程化指南").first()).toBeVisible();
    await expect(
      page.getByRole("link", { name: "E2E 专属密卷", exact: true })
    ).toBeVisible();
    await expect(page.getByText("星海孤航：远岸档案")).toHaveCount(0);
    await expect(page.getByText("内部策划案：2027科幻出版路线图")).toHaveCount(0);

    // Verify non-admin cannot access /admin
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/$/);

    // API check for reader1-only book (边缘信标) -> reader1 gets 200
    const r1BooksRes = await page.request.get("/api/books");
    const r1BooksJson = (await r1BooksRes.json()) as {
      books: Array<{ id: number; title: string }>;
    };
    const r1OnlyBook = r1BooksJson.books.find((b) =>
      b.title.includes("边缘信标")
    )!;
    const r1FileRes = await page.request.get(`/api/books/${r1OnlyBook.id}/file`);
    expect(r1FileRes.status()).toBe(200);

    await logout(page);

    // Login as reader2
    await loginAs(page, "reader2", "reader123");
    await page.goto("/books");
    await expect(page.getByText("星海孤航：远岸档案").first()).toBeVisible();
    await expect(page.getByText("边缘信标：深空调查手记")).toHaveCount(0);
    await expect(page.getByText("现代前端工程化指南")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "E2E 专属密卷", exact: true })).toHaveCount(0);
    await expect(page.getByText("内部策划案：2027科幻出版路线图")).toHaveCount(0);

    // Direct page visit to reader1-only book MUST be blocked without leaking title
    await page.goto(`/books/${r1OnlyBook.id}`);
    await expect(page.getByText("暂无权限查看此书")).toBeVisible();
    await expect(page.getByText("边缘信标：深空调查手记")).toHaveCount(0);

    await page.goto(`/read/${r1OnlyBook.id}`);
    await expect(page.getByText("暂无权限阅读此书")).toBeVisible();
    await expect(page.getByText("边缘信标：深空调查手记")).toHaveCount(0);

    // Direct API access to content & file MUST return 403
    const r2ContentRes = await page.request.get(
      `/api/books/${r1OnlyBook.id}/content`
    );
    expect(r2ContentRes.status()).toBe(403);
    const r2FileRes = await page.request.get(
      `/api/books/${r1OnlyBook.id}/file`
    );
    expect(r2FileRes.status()).toBe(403);

    await logout(page);
  });

  test("4. Client catalog cards, cover display, series detail, bookshelf & notes management", async ({
    page,
  }) => {
    await loginAs(page, "reader1", "reader123");

    // Catalog displays cover, title, author, publish date, publisher & filtering
    await page.goto("/books");
    await expect(page.getByText("重庆出版社").first()).toBeVisible();
    await expect(page.getByText("2008-01-01").first()).toBeVisible();
    await expect(page.getByText("刘慈欣").first()).toBeVisible();

    const firstCoverImg = page.locator("main img").first();
    await expect(firstCoverImg).toBeVisible();
    const naturalWidth = await firstCoverImg.evaluate(
      (el) => (el as HTMLImageElement).naturalWidth
    );
    expect(naturalWidth).toBeGreaterThan(0);

    // Search filter
    await page.getByPlaceholder(/搜索书名/).fill("三体");
    await expect(
      page.getByRole("link", { name: "《三体》", exact: true }).first()
    ).toBeVisible();
    await expect(page.getByText("分布式系统设计与实践笔记")).toHaveCount(0);

    // Series detail view
    await page.goto("/series");
    await expect(page.getByText("三体典藏系列").first()).toBeVisible();
    await page.getByText("三体典藏系列").first().click();
    await expect(page).toHaveURL(/\/series\/\d+$/);
    await expect(page.getByText("黑暗森林").first()).toBeVisible();

    // Add PDF book to shelf and manage shelf status on /shelf
    await page.goto("/books");
    await page.getByPlaceholder(/搜索书名/).fill("长安与丝绸之路");
    await page.getByRole("link", { name: "长安与丝绸之路：历史图鉴" }).first().click();
    await expect(page).toHaveURL(/\/books\/\d+$/);
    await expect(page.getByText("中华书局").first()).toBeVisible();

    await page.getByRole("button", { name: "加入书架" }).click();
    await page.goto("/shelf");
    await expect(page.getByText("长安与丝绸之路：历史图鉴").first()).toBeVisible();

    // Change status via select on shelf card
    const pdfShelfCard = page
      .locator("article, div.rounded-xl, div.rounded-2xl")
      .filter({ hasText: "长安与丝绸之路：历史图鉴" })
      .first();
    await pdfShelfCard.locator("select").selectOption("FINISHED");
    await page.getByRole("button", { name: /已读/ }).click();
    await expect(page.getByText("长安与丝绸之路：历史图鉴").first()).toBeVisible();

    await logout(page);
  });

  test("5. All 4 formats online reader (EPUB, TXT, MD, PDF), themes, TOC, progress & notes persistence", async ({
    page,
  }) => {
    await loginAs(page, "reader1", "reader123");

    const res = await page.request.get("/api/books");
    const { books } = (await res.json()) as {
      books: Array<{ id: number; title: string; format: string }>;
    };

    const epubBook = books.find((b) => b.title.includes("三体"))!;
    const txtBook = books.find((b) => b.format === "TXT")!;
    const mdBook = books.find((b) => b.title.includes("分布式系统设计"))!;
    const pdfBook = books.find((b) => b.format === "PDF")!;

    // --- EPUB Reader ---
    await page.goto(`/read/${epubBook.id}`);
    await expect(page.locator(".ebook-prose")).toBeVisible();
    await page.getByRole("button", { name: "下一章" }).first().click();
    await page.getByRole("button", { name: "夜间" }).click();
    await page.getByRole("button", { name: "A+" }).click();
    await expect(page.getByText(/已读 \d+%/).first()).toBeVisible();

    // Add a reading note & bookmark
    await page.getByRole("button", { name: "新增笔记" }).click();
    await page
      .locator('textarea')
      .first()
      .fill("三体第二宇宙观察记录：黑暗森林法则伏笔。");
    await page.getByRole("button", { name: "保存笔记" }).click();
    await expect(
      page.getByText("三体第二宇宙观察记录：黑暗森林法则伏笔。").first()
    ).toBeVisible();

    // Verify note appears in /notes hub
    await page.goto("/notes");
    await expect(
      page.getByText("三体第二宇宙观察记录：黑暗森林法则伏笔。").first()
    ).toBeVisible();

    // --- TXT Reader ---
    await page.goto(`/read/${txtBook.id}`);
    await expect(page.locator(".ebook-prose")).toBeVisible();
    await page.getByRole("button", { name: "目录" }).click();
    await expect(page.getByRole("button", { name: /第二章/ })).toBeVisible();
    await page.getByRole("button", { name: /第二章/ }).click();

    // --- Markdown Reader ---
    await page.goto(`/read/${mdBook.id}`);
    await expect(page.locator(".ebook-prose")).toBeVisible();
    await expect(page.locator(".ebook-prose h1, .ebook-prose h2").first()).toBeVisible();
    await expect(page.locator(".ebook-prose table")).toBeVisible();

    // --- PDF Canvas Reader ---
    await page.goto(`/read/${pdfBook.id}`);
    const canvas = page.locator("canvas").first();
    await expect(canvas).toBeVisible({ timeout: 20000 });
    await expect
      .poll(async () => canvas.evaluate((el) => (el as HTMLCanvasElement).width), {
        timeout: 15000,
      })
      .toBeGreaterThan(200);

    await expect(page.getByText("第 1 / 4 页")).toBeVisible();
    await page.getByRole("button", { name: "下一页" }).click();
    await expect(page.getByText("第 2 / 4 页")).toBeVisible();
    await expect(page.getByText(/已读 50%/)).toBeVisible();

    // Reload PDF reader -> confirms page 2 progress persisted & resumes!
    await page.reload();
    await expect(page.getByText("第 2 / 4 页")).toBeVisible({ timeout: 20000 });

    await logout(page);
  });
});
