import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function buildE2eMobiBuffer(
  fullName: string,
  author: string,
  publisher: string,
  html: string
): Buffer {
  const fullNameBuf = Buffer.from(fullName, "utf8");
  const exthItems = [
    { type: 100, val: author },
    { type: 101, val: publisher },
    { type: 104, val: "9787000099999" },
    { type: 201, val: 0 }, // cover at firstImageIndex + 0
  ];
  const exthRecs = exthItems.map((item) => {
    const data =
      typeof item.val === "number"
        ? (() => {
            const b = Buffer.alloc(4);
            b.writeUInt32BE(item.val, 0);
            return b;
          })()
        : Buffer.from(item.val, "utf8");
    const b = Buffer.alloc(8 + data.length);
    b.writeUInt32BE(item.type, 0);
    b.writeUInt32BE(8 + data.length, 4);
    data.copy(b, 8);
    return b;
  });
  const exthPayload = Buffer.concat(exthRecs);
  const exthHeader = Buffer.alloc(12 + exthPayload.length);
  exthHeader.write("EXTH", 0, "ascii");
  exthHeader.writeUInt32BE(12 + exthPayload.length, 4);
  exthHeader.writeUInt32BE(exthRecs.length, 8);
  exthPayload.copy(exthHeader, 12);

  const mobiLen = 232;
  const mobiHeader = Buffer.alloc(mobiLen);
  mobiHeader.write("MOBI", 0, "ascii");
  mobiHeader.writeUInt32BE(mobiLen, 4);
  mobiHeader.writeUInt32BE(2, 8);
  mobiHeader.writeUInt32BE(65001, 12);
  mobiHeader.writeUInt32BE(6, 16);
  mobiHeader.writeUInt32BE(16 + mobiLen + exthHeader.length, 0x44);
  mobiHeader.writeUInt32BE(fullNameBuf.length, 0x48);
  mobiHeader.writeUInt32BE(0x40, 0x70);
  mobiHeader.writeUInt32BE(0xffffffff, 0x6c);
  mobiHeader.writeUInt32BE(2, 0x5c); // firstImageIndex = record 2

  const htmlBuf = Buffer.from(html, "utf8");
  const r0 = Buffer.concat([Buffer.alloc(16), mobiHeader, exthHeader, fullNameBuf]);
  r0.writeUInt16BE(1, 0);
  r0.writeUInt32BE(htmlBuf.length, 4);
  r0.writeUInt16BE(1, 8);
  r0.writeUInt16BE(0, 12);

  const tinyPng = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8cfc000000301010018dd8db00000000049454e44ae426082",
    "hex"
  );

  const records = [r0, htmlBuf, tinyPng];
  const palm = Buffer.alloc(78);
  palm.write("E2EMobi", 0, "ascii");
  palm.write("BOOKMOBI", 60, "ascii");
  palm.writeUInt16BE(records.length, 76);
  const offsets = Buffer.alloc(records.length * 8);
  let cursor = 78 + offsets.length;
  for (let i = 0; i < records.length; i++) {
    offsets.writeUInt32BE(cursor, i * 8);
    cursor += records[i].length;
  }
  return Buffer.concat([palm, offsets, ...records]);
}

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
  test("1. Guest public reading, auth redirect on private pages, invalid password guard, and admin dashboard", async ({
    page,
  }) => {
    // Unauthenticated guest can browse homepage without redirect, sees login/register, hides personal blocks
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("link", { name: "登录", exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "注册", exact: true }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: "我的书架" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "我的笔记" })).toHaveCount(0);
    await expect(page.getByText("继续阅读")).toHaveCount(0);
    await expect(page.getByText("《三体》").first()).toBeVisible();
    await expect(page.getByText("星海孤航：远岸档案")).toHaveCount(0);
    await expect(page.getByText("内部策划案：2027科幻出版路线图")).toHaveCount(0);

    // Personal pages still redirect unauthenticated guests to /login
    await page.goto("/shelf");
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/notes");
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/login");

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

    // Series: verify seeded series, fixed 6rem cover width & open volume manager on《三体典藏系列》
    await page.goto("/admin/series");
    await expect(page.getByText("三体典藏系列").first()).toBeVisible();
    await expect(page.getByText("计算机系统精讲").first()).toBeVisible();
    const seriesCoverWidths = await page.evaluate(() => {
      const covers = Array.from(document.querySelectorAll<HTMLElement>("div")).filter(
        (el) => el.classList.contains("shrink-0") && el.style.width === "6rem"
      );
      return covers.map((el) => Math.round(el.getBoundingClientRect().width));
    });
    expect(seriesCoverWidths.length).toBeGreaterThanOrEqual(2);
    for (const w of seriesCoverWidths) {
      expect(w).toBe(96);
    }
    await page
      .locator("div", { hasText: "三体典藏系列" })
      .getByRole("button", { name: "管理卷册" })
      .first()
      .click();
    const seriesVolDialog = page.getByRole("dialog");
    await expect(seriesVolDialog).toBeVisible();
    await expect(seriesVolDialog.getByText(/第1卷|第 1 卷/).first()).toBeVisible();

    // Multi-select add books by click order (click 内部策划案 first -> vol 3, then 星海孤航 -> vol 4)
    await seriesVolDialog
      .getByLabel("选择加入丛书：《内部策划案：2027科幻出版路线图》", { exact: true })
      .check();
    await seriesVolDialog
      .getByLabel("选择加入丛书：《星海孤航：远岸档案》", { exact: true })
      .check();
    await expect(seriesVolDialog.getByText("第 3 卷").first()).toBeVisible();
    await expect(seriesVolDialog.getByText("第 4 卷").first()).toBeVisible();
    await seriesVolDialog
      .getByRole("button", { name: /加入本丛书（已选 2 本）/ })
      .click();
    await expect(seriesVolDialog.getByText("第 3 卷 · 《内部策划案：2027科幻出版路线图》")).toBeVisible({ timeout: 15000 });
    await expect(seriesVolDialog.getByText("第 4 卷 · 《星海孤航：远岸档案》")).toBeVisible();
    await seriesVolDialog.getByRole("button", { name: "完成" }).click();

    // Users: open per-user book access assignment modal for reader2
    await page.goto("/admin/users");
    await expect(page.getByText("林墨轩").first()).toBeVisible();
    await expect(page.getByText("苏晚晴").first()).toBeVisible();

    await page.getByRole("button", { name: "分配书籍权限：苏晚晴" }).click();
    const accessDialog = page.getByRole("dialog");
    await expect(accessDialog).toBeVisible();
    await expect(accessDialog.getByText("星海孤航：远岸档案").first()).toBeVisible();
    await accessDialog.getByRole("button", { name: "关闭权限分配弹窗" }).click();

    // Books: verify file path is displayed in admin list & search by filename works
    await page.goto("/admin/books");
    await expect(page.getByText("内部策划案：2027科幻出版路线图").first()).toBeVisible();
    await expect(page.getByText("三体典藏系列").first()).toBeVisible();
    await expect(page.getByText(/data\/books\/.+/).first()).toBeVisible();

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

    // Replace with a real MOBI file and verify embedded EXTH metadata & cover are parsed and saved
    const tmpMobiPath = path.join(os.tmpdir(), "e2e-sample-book.mobi");
    fs.writeFileSync(
      tmpMobiPath,
      buildE2eMobiBuffer(
        "星海孤航：MOBI典藏版",
        "顾星河",
        "远航出版社",
        "<html><body><h1>第一章 信号</h1><p>深空监测站捕获到一段神秘脉冲。</p><mbp:pagebreak/><h2>第二章 回声</h2><p>舰队驶向未知星域。</p></body></html>"
      )
    );
    await replaceDialog.locator("#book-file-input").setInputFiles(tmpMobiPath);
    await expect(replaceDialog.locator("#book-title")).toHaveValue(
      "星海孤航：MOBI典藏版",
      { timeout: 15000 }
    );
    await expect(replaceDialog.locator("#book-author")).toHaveValue("顾星河");
    await expect(replaceDialog.locator("#book-publisher")).toHaveValue("远航出版社");
    await expect(replaceDialog.locator("#book-isbn")).toHaveValue("9787000099999");
    await replaceDialog.getByRole("button", { name: "保存书籍" }).click();
    await expect(replaceDialog).toHaveCount(0, { timeout: 15000 });
    const mobiRow = page.locator("tbody tr", { hasText: "星海孤航：MOBI典藏版" });
    await expect(mobiRow).toBeVisible({ timeout: 15000 });
    await expect(mobiRow.getByText("MOBI", { exact: true })).toBeVisible();

    // Open newly uploaded MOBI book in online reader and verify chapters render cleanly
    await mobiRow.getByRole("link", { name: "阅读" }).click();
    await expect(page).toHaveURL(/\/read\/[0-9a-f-]{36}$/);
    await expect(page.locator(".ebook-prose")).toContainText("深空监测站捕获到一段神秘脉冲");
    await page.getByRole("button", { name: "下一章" }).first().click();
    await expect(page.locator(".ebook-prose")).toContainText("舰队驶向未知星域");
    await page.goto("/admin/books");

    fs.rmSync(tmpReplaceA, { force: true });
    fs.rmSync(tmpReplaceB, { force: true });
    fs.rmSync(tmpMobiPath, { force: true });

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

    // Batch Edit UI test: select 2 books and bulk update author + publisher
    await page
      .getByLabel("选择书籍：目录扫描专属书", { exact: true })
      .check();
    await page
      .getByLabel("选择书籍：E2E 专属密卷", { exact: true })
      .check();
    await page.getByRole("button", { name: /批量编辑 \(2 本\)/ }).click();
    const batchDialog = page.getByRole("dialog", { name: "批量编辑书籍" });
    await expect(batchDialog).toBeVisible();
    await batchDialog.getByLabel("修改作者").check();
    await batchDialog.getByLabel("批量设置作者").fill("批量统一作者");
    await batchDialog.getByLabel("修改出版社").check();
    await batchDialog.getByLabel("批量设置出版社").fill("批量统一出版社");
    await batchDialog.getByLabel("修改标签").check();
    await batchDialog.getByLabel("批量设置标签").fill("批量标签甲, 批量标签乙");
    await batchDialog.getByRole("button", { name: /保存批量修改/ }).click();
    await expect(batchDialog).toHaveCount(0, { timeout: 15000 });
    const batchRow1 = page.locator("tbody tr", { hasText: "目录扫描专属书" });
    const batchRow2 = page.locator("tbody tr", { hasText: "E2E 专属密卷" });
    await expect(batchRow1.getByText("批量统一作者").first()).toBeVisible();
    await expect(batchRow1.getByText("批量统一出版社").first()).toBeVisible();
    await expect(batchRow1.getByText("#批量标签甲", { exact: true })).toBeVisible();
    await expect(batchRow1.getByText("#批量标签乙", { exact: true })).toBeVisible();
    await expect(batchRow2.getByText("批量统一作者").first()).toBeVisible();
    await expect(batchRow2.getByText("批量统一出版社").first()).toBeVisible();
    await expect(batchRow2.getByText("#批量标签甲", { exact: true })).toBeVisible();
    await expect(batchRow2.getByText("#批量标签乙", { exact: true })).toBeVisible();

    // Also verify batch tag replace via API payload (string & array compatibility)
    const batchBooksListRes = await page.request.get("/api/books");
    const batchBooksListJson = (await batchBooksListRes.json()) as {
      books: Array<{ id: number; title: string; tags: string[] }>;
    };
    const targetBookIds = batchBooksListJson.books
      .filter(
        (b) => b.title === "目录扫描专属书" || b.title === "E2E 专属密卷"
      )
      .map((b) => b.id);
    expect(targetBookIds).toHaveLength(2);
    const replaceTagsRes = await page.request.post("/api/admin/books/batch-update", {
      data: {
        bookIds: targetBookIds,
        tags: { mode: "replace", values: ["替换后标签"] },
      },
    });
    expect(replaceTagsRes.status()).toBe(200);
    const afterReplaceRes = await page.request.get("/api/books");
    const afterReplaceJson = (await afterReplaceRes.json()) as {
      books: Array<{ id: number; tags: string[] }>;
    };
    for (const id of targetBookIds) {
      expect(afterReplaceJson.books.find((b) => b.id === id)?.tags).toEqual([
        "替换后标签",
      ]);
    }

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
      books: Array<{ id: number; publicId: string; title: string }>;
    };
    const r1OnlyBook = r1BooksJson.books.find((b) =>
      b.title.includes("边缘信标")
    )!;
    const pubBook = r1BooksJson.books.find((b) =>
      b.title.includes("三体")
    )!;
    const r1FileRes = await page.request.get(`/api/books/${r1OnlyBook.publicId}/file`);
    expect(r1FileRes.status()).toBe(200);

    // Logout and login as reader2 to obtain reader2's restricted book UUID before guest probing
    await logout(page);
    await loginAs(page, "reader2", "reader123");
    const r2BooksRes = await page.request.get("/api/books");
    const r2BooksJson = (await r2BooksRes.json()) as {
      books: Array<{ id: number; publicId: string; title: string }>;
    };
    const privBook = r2BooksJson.books.find((b) =>
      b.title.includes("星海孤航：远岸档案")
    )!;
    expect(privBook).toBeTruthy();
    await logout(page);

    const pubMobiBook = r1BooksJson.books.find((b) =>
      b.title.includes("星海孤航：MOBI典藏版")
    )!;
    // Guest can read PUBLIC book via UUID (cover link & detail & reader) with NO shelf/notes/progress UI
    await page.goto("/books");
    const guestPubCard = page.locator("article", { hasText: pubMobiBook.title }).first();
    await guestPubCard.locator('a[href^="/books/"]').first().click();
    await expect(page).toHaveURL(new RegExp(`/books/${pubMobiBook.publicId}$`));
    await expect(page.getByRole("heading", { name: pubMobiBook.title })).toBeVisible();
    await expect(page.getByRole("button", { name: /加入书架/ })).toHaveCount(0);
    await expect(page.getByText("本书书签与笔记")).toHaveCount(0);
    await page.getByRole("link", { name: "开始阅读" }).click();
    await expect(page).toHaveURL(new RegExp(`/read/${pubMobiBook.publicId}$`));
    await expect(page.locator(".ebook-prose")).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "添加书签" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "新增笔记" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /书签与笔记/ })).toHaveCount(0);
    await expect(page.getByText(/已读 \d+%/)).toHaveCount(0);

    // Guest blocked from non-public book by UUID -> shows login prompt without leaking title
    await page.goto(`/books/${privBook.publicId}`);
    await expect(page.getByText("请先登录后查看此书")).toBeVisible();
    await expect(page.getByText(privBook.title)).toHaveCount(0);

    await page.goto(`/read/${privBook.publicId}`);
    await expect(page.getByText("请先登录后阅读此书")).toBeVisible();
    await expect(page.getByText(privBook.title)).toHaveCount(0);

    const guestPrivApi = await page.request.get(`/api/books/${privBook.publicId}/content`);
    expect(guestPrivApi.status()).toBe(401);

    // Numeric ID URLs are strictly rejected (404) to prevent ID enumeration
    await page.goto(`/read/${pubBook.id}`);
    await expect(page.getByText("书籍不存在")).toBeVisible();
    await page.goto(`/books/${privBook.id}`);
    await expect(page.getByText("书籍不存在")).toBeVisible();

    // Login as reader2
    await loginAs(page, "reader2", "reader123");
    await page.goto("/books");
    await expect(page.getByText("星海孤航：远岸档案").first()).toBeVisible();
    await expect(page.getByText("边缘信标：深空调查手记")).toHaveCount(0);
    await expect(page.getByText("现代前端工程化指南")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "E2E 专属密卷", exact: true })).toHaveCount(0);
    await expect(page.getByText("内部策划案：2027科幻出版路线图")).toHaveCount(0);

    // Direct page visit to reader1-only book MUST be blocked without leaking title
    await page.goto(`/books/${r1OnlyBook.publicId}`);
    await expect(page.getByText("暂无权限查看此书")).toBeVisible();
    await expect(page.getByText("边缘信标：深空调查手记")).toHaveCount(0);

    await page.goto(`/read/${r1OnlyBook.publicId}`);
    await expect(page.getByText("暂无权限阅读此书")).toBeVisible();
    await expect(page.getByText("边缘信标：深空调查手记")).toHaveCount(0);

    // Direct API access to content & file MUST return 403
    const r2ContentRes = await page.request.get(
      `/api/books/${r1OnlyBook.publicId}/content`
    );
    expect(r2ContentRes.status()).toBe(403);
    const r2FileRes = await page.request.get(
      `/api/books/${r1OnlyBook.publicId}/file`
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
    await expect
      .poll(
        async () =>
          firstCoverImg.evaluate((el) => (el as HTMLImageElement).naturalWidth),
        { timeout: 10000 }
      )
      .toBeGreaterThan(0);

    // Search filter: searching a series volume aggregates into one Series Card in /books
    await page.getByPlaceholder(/搜索书名/).fill("三体");
    const seriesCardLink = page.getByRole("link", {
      name: "《三体典藏系列》",
      exact: true,
    });
    await expect(seriesCardLink).toBeVisible();
    const threeBodyCard = page.locator("article", { has: seriesCardLink });
    await expect(threeBodyCard.getByText("丛书 · 2卷")).toBeVisible();
    // Individual volumes of the series should NOT occupy separate card slots in /books
    await expect(
      page.getByRole("link", { name: "《三体》", exact: true })
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "《黑暗森林》", exact: true })
    ).toHaveCount(0);
    await expect(page.getByText("分布式系统设计与实践笔记")).toHaveCount(0);

    // Clear search and click the Series Card CTA to pick a specific volume to read
    await page.getByRole("button", { name: "清空搜索" }).click();
    await page.getByRole("link", { name: "选择卷册阅读（2卷）" }).first().click();
    await expect(page).toHaveURL(/\/series\/\d+/);
    await expect(page.getByText("《三体》", { exact: true })).toBeVisible();
    await expect(page.getByText("《黑暗森林》", { exact: true })).toBeVisible();
    // Pick specific volume《三体》to read directly from series page
    await page
      .locator("div", { hasText: "《三体》" })
      .getByRole("link", { name: /阅读/ })
      .first()
      .click();
    await expect(page).toHaveURL(/\/read\/[0-9a-f-]{36}/);
    await expect(page.locator(".ebook-prose")).toBeVisible();

    // Return to catalog to add standalone PDF book to shelf
    await page.goto("/books");
    await page.getByPlaceholder(/搜索书名/).fill("长安与丝绸之路");
    await page.locator('a[href^="/books/"]', { hasText: "长安与丝绸之路" }).first().click();
    await expect(page).toHaveURL(/\/books\/[0-9a-f-]{36}$/);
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
      books: Array<{ id: number; publicId: string; title: string; format: string }>;
    };

    const epubBook = books.find((b) => b.title.includes("三体"))!;
    const txtBook = books.find((b) => b.format === "TXT")!;
    const mdBook = books.find((b) => b.title.includes("分布式系统设计"))!;
    const pdfBook = books.find((b) => b.title.includes("长安"))!;

    // --- EPUB Reader ---
    await page.goto(`/read/${epubBook.publicId}`);
    await expect(page.locator(".ebook-prose")).toBeVisible();
    await page.getByRole("button", { name: "下一章" }).first().click();
    await page.getByRole("button", { name: "夜间" }).click();
    // Font size moved into the settings drawer (persistent bottom bar shell)
    await page.getByRole("button", { name: "设置" }).click();
    await page.getByRole("button", { name: "A+" }).click();
    await expect(page.getByText(/已读 \d+%/).first()).toBeVisible();

    // Add a reading note (notes drawer opens from the bottom bar)
    await page.getByRole("button", { name: "书签与笔记" }).click();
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
    await page.goto(`/read/${txtBook.publicId}`);
    await expect(page.locator(".ebook-prose")).toBeVisible();
    await page.getByRole("button", { name: "目录" }).click();
    await expect(page.getByRole("button", { name: /第二章/ })).toBeVisible();
    await page.getByRole("button", { name: /第二章/ }).click();

    // --- Markdown Reader ---
    await page.goto(`/read/${mdBook.publicId}`);
    await expect(page.locator(".ebook-prose")).toBeVisible();
    await expect(page.locator(".ebook-prose h1, .ebook-prose h2").first()).toBeVisible();
    await expect(page.locator(".ebook-prose table")).toBeVisible();

    // --- PDF Canvas Reader ---
    await page.goto(`/read/${pdfBook.publicId}`);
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

  test("6. Reader shelf upload, SHA-256 deduplication visibility sharing & admin public review", async ({
    page,
  }) => {
    const uniqueTitle = "E2E读者自传专属小说";
    const bookFilePayload = {
      name: `${uniqueTitle}.txt`,
      mimeType: "text/plain",
      buffer: Buffer.from(
        "第一章 秘密手稿\n这是一本仅供上传者可见的个人电子书，用于测试哈希去重与审核公开流程。\n",
        "utf8"
      ),
    };

    // 1. reader1 uploads book in /shelf without requesting public
    await loginAs(page, "reader1", "reader123");
    await page.goto("/shelf");
    await page.getByRole("button", { name: "上传书籍", exact: true }).click();
    const uploadDialog = page.getByRole("dialog", {
      name: "上传书籍到我的书架",
    });
    await expect(uploadDialog).toBeVisible();
    await uploadDialog
      .locator("#shelf-book-file")
      .setInputFiles(bookFilePayload);
    await expect(uploadDialog.locator("#shelf-book-title")).toHaveValue(
      uniqueTitle,
      { timeout: 15000 }
    );
    await uploadDialog.locator("#shelf-book-author").fill("读者一号");
    await uploadDialog.getByRole("button", { name: "确认上传" }).click();
    await expect(uploadDialog).toHaveCount(0, { timeout: 15000 });

    const r1Card = page.locator("article", { hasText: uniqueTitle });
    await expect(r1Card).toBeVisible();
    await expect(r1Card.getByText("非公开 · 仅授权可见")).toBeVisible();

    // 2. reader2 cannot see this non-public book in /books
    await logout(page);
    await loginAs(page, "reader2", "reader123");
    await page.goto("/books");
    await expect(page.getByText(uniqueTitle)).toHaveCount(0);

    // 3. reader2 uploads the exact same file in /shelf -> SHA-256 match adds reader2 as visible user
    await page.goto("/shelf");
    await page.getByRole("button", { name: "上传书籍", exact: true }).click();
    const r2UploadDialog = page.getByRole("dialog", {
      name: "上传书籍到我的书架",
    });
    await r2UploadDialog
      .locator("#shelf-book-file")
      .setInputFiles(bookFilePayload);
    await expect(
      r2UploadDialog.getByTestId("shelf-duplicate-notice")
    ).toBeVisible({ timeout: 15000 });
    await r2UploadDialog.getByRole("button", { name: "确认上传" }).click();
    await expect(r2UploadDialog).toHaveCount(0, { timeout: 15000 });

    const r2Card = page.locator("article", { hasText: uniqueTitle });
    await expect(r2Card).toBeVisible();
    await expect(r2Card.getByText("非公开 · 仅授权可见")).toBeVisible();
    await expect(
      page.getByText(/已为您新增可见权限并加入书架/)
    ).toBeVisible();

    // reader2 can now open the book detail page
    await r2Card.getByRole("link", { name: uniqueTitle, exact: true }).click();
    await expect(page.getByRole("heading", { name: uniqueTitle })).toBeVisible();
    await expect(page.getByText("非公开 · 仅授权可见")).toBeVisible();

    // 4. reader1 requests public from /shelf
    await logout(page);
    await loginAs(page, "reader1", "reader123");
    await page.goto("/shelf");
    const r1CardAgain = page.locator("article", { hasText: uniqueTitle });
    await r1CardAgain.getByRole("button", { name: "申请公开" }).click();
    await expect(r1CardAgain.getByText("公开审核中")).toBeVisible({
      timeout: 15000,
    });

    // 4b. Verify TXT lazy chapter loading via /api/books/[id]/chapter
    const txtBooksRes = await page.request.get("/api/books");
    const txtBooksJson = (await txtBooksRes.json()) as {
      books: Array<{ id: number; publicId: string; title: string }>;
    };
    const uploadedTxt = txtBooksJson.books.find((b) => b.title === uniqueTitle)!;
    const ch0Res = await page.request.get(
      `/api/books/${uploadedTxt.publicId}/chapter?index=0`
    );
    expect(ch0Res.status()).toBe(200);
    const ch0Json = (await ch0Res.json()) as {
      chapter: { title: string; html: string };
      totalChapters: number;
    };
    expect(ch0Json.totalChapters).toBe(1);
    expect(ch0Json.chapter.title).toContain("秘密手稿");
    expect(ch0Json.chapter.html).toContain("个人电子书");

    // 5. admin reviews & approves public request in /admin/books
    await logout(page);
    await loginAs(page, "admin", "admin123");
    await page.goto("/admin/books?review=PENDING");
    const pendingRow = page.locator("tbody tr", { hasText: uniqueTitle });
    await expect(pendingRow).toBeVisible({ timeout: 15000 });
    await pendingRow
      .getByRole("button", { name: `通过公开申请：${uniqueTitle}` })
      .click();
    const approveDialog = page.getByRole("dialog", {
      name: "审核通过公开申请",
    });
    await expect(approveDialog).toBeVisible();
    await approveDialog.locator("#review-note").fill("内容完整，审核通过");
    await approveDialog.getByRole("button", { name: "确认通过并公开" }).click();
    await expect(approveDialog).toHaveCount(0, { timeout: 15000 });

    // Filter all books and verify book is now PUBLIC
    await page.goto("/admin/books");
    const approvedRow = page.locator("tbody tr", { hasText: uniqueTitle });
    await expect(approvedRow.getByText("公开").first()).toBeVisible();

    // Admin manages (deletes) the test book cleanly
    await approvedRow
      .getByRole("button", { name: `删除书籍：${uniqueTitle}` })
      .click();
    const delDialog = page.getByRole("dialog", { name: "确认删除书籍" });
    await delDialog.getByRole("button", { name: "确认删除" }).click();
    await expect(delDialog).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator("tbody tr", { hasText: uniqueTitle })).toHaveCount(
      0
    );

    await logout(page);
  });

  test("7. Login page hides demo accounts and self-registration works end-to-end", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.getByText("演示账号快捷填充")).toHaveCount(0);
    await expect(page.getByText("admin123")).toHaveCount(0);
    await expect(page.getByText("reader123")).toHaveCount(0);

    // Navigate from login to register
    await page.getByRole("link", { name: "立即注册" }).click();
    await expect(page).toHaveURL(/\/register$/);

    const newUsername = `e2e_reg_${Date.now()}`;
    const newDisplayName = "E2E注册读者";

    // Mismatched password shows client validation error
    await page.locator('input[name="username"]').fill(newUsername);
    await page.locator('input[name="displayName"]').fill(newDisplayName);
    await page.locator('input[name="password"]').fill("pass1234");
    await page.locator('input[name="confirmPassword"]').fill("pass9999");
    await page.getByRole("button", { name: "注册并进入书阁" }).click();
    await expect(page.getByText("两次输入的密码不一致")).toBeVisible();

    // Fix password and submit valid registration
    await page.locator('input[name="confirmPassword"]').fill("pass1234");
    await page.getByRole("button", { name: "注册并进入书阁" }).click();
    await page.waitForURL((url) => url.pathname === "/", { timeout: 15000 });

    // Newly registered user is logged in as reader (not admin)
    await expect(page.getByText(newDisplayName).first()).toBeVisible();
    await expect(page.getByText("读者").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "管理后台" })).toHaveCount(0);

    // Logout and verify duplicate registration error + fresh login works
    await logout(page);
    await page.goto("/register");
    await page.locator('input[name="username"]').fill(newUsername);
    await page.locator('input[name="displayName"]').fill("重复账号");
    await page.locator('input[name="password"]').fill("pass1234");
    await page.locator('input[name="confirmPassword"]').fill("pass1234");
    await page.getByRole("button", { name: "注册并进入书阁" }).click();
    await expect(page.getByText("该用户名已被注册")).toBeVisible();

    await page.getByRole("link", { name: "返回登录" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await loginAs(page, newUsername, "pass1234");
    await expect(page.getByText(newDisplayName).first()).toBeVisible();
    await logout(page);
  });

  test("8. Default scan directory, book share link auto-visibility on login & fixed-height paginated reader", async ({
    page,
  }) => {
    // 1. Admin opens DirectoryImportPanel -> default scan directory is prefilled with /library/localStore
    await loginAs(page, "admin", "admin123");
    await page.goto("/admin/books");
    await page.getByRole("button", { name: "目录扫描导入" }).click();
    const dirDialog = page.getByRole("dialog", { name: "新建书籍" });
    await expect(dirDialog).toBeVisible();
    await expect(dirDialog.locator("#scan-server-dir-path")).toHaveValue(
      "/library/localStore"
    );
    await dirDialog.getByRole("button", { name: "关闭弹窗" }).click();

    // Admin uploads a public multi-chapter book for fixed-height pagination test
    const sampleTxtPath = path.join(os.tmpdir(), "e2e-paginate-book.txt");
    fs.writeFileSync(
      sampleTxtPath,
      [
        "第一章 翻页测试开篇",
        ...Array.from(
          { length: 20 },
          (_, i) =>
            `段落 ${i + 1}：这是一段用于测试固定页面高度与翻页模式的正文内容，确保多栏布局能够按视口高度精准分页并支持按钮与键盘翻页。`
        ),
        "第二章 翻页测试续章",
        "第二章正文内容，验证跨章翻页衔接。",
      ].join("\n"),
      "utf8"
    );
    await page.getByRole("button", { name: "新建书籍" }).click();
    const createDlg = page.getByRole("dialog", { name: "新建书籍" });
    await createDlg.locator("#book-file-input").setInputFiles(sampleTxtPath);
    await expect(createDlg.locator("#book-title")).toHaveValue(
      "e2e-paginate-book",
      { timeout: 15000 }
    );
    await createDlg.locator("#book-title").fill("E2E翻页模式测试书");
    await createDlg.getByRole("button", { name: "保存书籍" }).click();
    await expect(createDlg).toHaveCount(0, { timeout: 15000 });
    fs.rmSync(sampleTxtPath, { force: true });

    // 2. reader1 generates a private book share link from /books/[publicId]
    await logout(page);
    await loginAs(page, "reader1", "reader123");
    const r1ListRes = await page.request.get("/api/books");
    const r1List = (await r1ListRes.json()) as {
      books: Array<{ publicId: string; title: string }>;
    };
    const reader1Only = r1List.books.find((b) =>
      b.title.includes("边缘信标")
    )!;
    await page.goto(`/books/${reader1Only.publicId}`);
    await page.getByRole("button", { name: "分享书籍" }).click();
    const shareDialog = page.getByRole("dialog", { name: "分享书籍链接" });
    await expect(shareDialog).toBeVisible({ timeout: 15000 });
    await expect(shareDialog.locator("#book-share-url")).toHaveValue(
      new RegExp(`/read/${reader1Only.publicId}\\?share=[0-9a-f]{32}$`)
    );
    const shareUrl = await shareDialog.locator("#book-share-url").inputValue();
    const sharePath = new URL(shareUrl).pathname + new URL(shareUrl).search;
    await shareDialog.getByRole("button", { name: "关闭分享弹窗" }).click();

    // 3. reader2 visits reader1's private share link -> auto-granted visibility & opens reader!
    await logout(page);
    await loginAs(page, "reader2", "reader123");
    await page.goto(sharePath);
    await expect(page).toHaveURL(new RegExp(`/read/${reader1Only.publicId}`), {
      timeout: 15000,
    });
    await expect(page.locator(".ebook-prose")).toBeVisible({ timeout: 15000 });

    // 4. Fixed viewport height & Page-Turn mode verification on public multi-chapter TXT
    const guestBooksRes = await page.request.get("/api/books");
    const guestBooks = (await guestBooksRes.json()) as {
      books: Array<{ publicId: string; title: string }>;
    };
    const paginateBook = guestBooks.books.find(
      (b) => b.title === "E2E翻页模式测试书"
    )!;
    await page.goto(`/read/${paginateBook.publicId}`);
    await expect(page.locator(".ebook-prose")).toBeVisible({ timeout: 15000 });

    // Outer page viewport must be locked (no outer scroll growth)
    const viewportLock = await page.evaluate(() => {
      const root = document.querySelector(".ebook-reader-viewport");
      return {
        bodyOverflow: getComputedStyle(document.body).overflow,
        rootOverflow: root ? getComputedStyle(root).overflow : "",
        docScrollable: document.documentElement.scrollHeight > window.innerHeight + 4,
      };
    });
    expect(viewportLock.bodyOverflow).toBe("hidden");
    expect(viewportLock.rootOverflow).toBe("hidden");
    expect(viewportLock.docScrollable).toBe(false);

    // Switch to Page-Turn mode -> verify dynamic multi-page pagination & prev/next navigation
    await page.getByRole("button", { name: "设置" }).click();
    await page.getByRole("button", { name: "翻页", exact: true }).click();
    await expect(page.getByTestId("paginated-reader-article")).toBeVisible();
    await expect(page.getByTestId("paginated-page-indicator")).toHaveText(
      /^第 1 \/ [2-9]\d* 页$/,
      { timeout: 10000 }
    );
    await page.getByRole("button", { name: "下一页" }).click();
    await expect(page.getByTestId("paginated-page-indicator")).toHaveText(
      /^第 2 \/ [2-9]\d* 页$/
    );
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByTestId("paginated-page-indicator")).toHaveText(
      /^第 1 \/ [2-9]\d* 页$/
    );
    // Open TOC -> switch to Chapter 2 in page-turn mode and confirm pagination resets cleanly
    await page.getByRole("button", { name: "目录" }).click();
    await page.getByRole("button", { name: /第二章 翻页测试续章/ }).click();
    await expect(
      page.getByText(/第 \d+ \/ \d+ 章 · 第二章 翻页测试续章/)
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("paginated-page-indicator")).toHaveText(
      "第 1 / 1 页"
    );
    await page.getByRole("button", { name: "关闭目录" }).click();

    // Switch back to Scroll mode
    await page.getByRole("button", { name: "设置" }).click();
    await page.getByRole("button", { name: "滚动", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "第二章 翻页测试续章" })
    ).toBeVisible();

    await logout(page);
  });
});
