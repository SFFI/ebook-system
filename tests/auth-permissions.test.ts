import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  SESSION_COOKIE_NAME,
  SESSION_TTL_DAYS,
  createSession,
  deleteSession,
  getCurrentUserFromRequest,
  getUserBySessionToken,
  hashPassword,
  parseSessionTokenFromCookieHeader,
  registerUser,
  requireApiAdmin,
  requireApiUser,
  verifyPassword,
} from "@/lib/auth";
import { getDb, nowIso, resetDbForPath } from "@/lib/db";
import {
  canUserAccessBook,
  canUserAccessBookById,
  getAccessibleBookIdsForUser,
  listAllowedUserIdsForBook,
  setBookAllowedUsers,
  setUserBookAccessBatch,
} from "@/lib/permissions";
import type { BookRecord, UserRecord } from "@/lib/types";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { GET as adminUsersGet, POST as adminUsersPost } from "@/app/api/admin/users/route";
import {
  DELETE as adminUserDelete,
  GET as adminUserGet,
  PATCH as adminUserPatch,
} from "@/app/api/admin/users/[id]/route";

function seedUser(
  username: string,
  displayName: string,
  password: string,
  role: "ADMIN" | "USER" = "USER",
  status: "ACTIVE" | "DISABLED" = "ACTIVE",
  email: string | null = null
): UserRecord {
  const db = getDb();
  const ts = nowIso();
  const res = db
    .prepare(
      `INSERT INTO users (username, display_name, email, password_hash, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(username, displayName, email, hashPassword(password), role, status, ts, ts);

  return db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(Number(res.lastInsertRowid)) as unknown as UserRecord;
}

function seedBook(
  title: string,
  visibility: "PUBLIC" | "RESTRICTED" | "PRIVATE",
  author = "测试作者"
): BookRecord {
  const db = getDb();
  const ts = nowIso();
  const res = db
    .prepare(
      `INSERT INTO books (title, author, format, file_path, visibility, created_at, updated_at)
       VALUES (?, ?, 'EPUB', ?, ?, ?, ?)`
    )
    .run(title, author, `${title}.epub`, visibility, ts, ts);

  return db
    .prepare("SELECT * FROM books WHERE id = ?")
    .get(Number(res.lastInsertRowid)) as unknown as BookRecord;
}

function cookieHeaderForToken(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}`;
}

describe("Authentication, Sessions, Permissions & Admin User Management", () => {
  let tmpDir: string;
  let dbPath: string;
  const originalDbPath = process.env.DATABASE_PATH;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-auth-test-"));
    dbPath = path.join(tmpDir, "auth-test.db");
    process.env.DATABASE_PATH = dbPath;
    getDb(dbPath);
  });

  afterEach(() => {
    resetDbForPath(dbPath);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  afterAll(() => {
    if (originalDbPath === undefined) {
      delete process.env.DATABASE_PATH;
    } else {
      process.env.DATABASE_PATH = originalDbPath;
    }
  });

  describe("Password hashing & verification", () => {
    it("hashes with scrypt format and verifies with timingSafeEqual", () => {
      const hash1 = hashPassword("admin123");
      const hash2 = hashPassword("admin123");

      expect(hash1).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
      expect(hash2).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
      expect(hash1).not.toBe(hash2);

      expect(verifyPassword("admin123", hash1)).toBe(true);
      expect(verifyPassword("admin123", hash2)).toBe(true);
      expect(verifyPassword("wrong-pass", hash1)).toBe(false);
    });

    it("returns false safely on malformed stored hashes", () => {
      expect(verifyPassword("admin123", "")).toBe(false);
      expect(verifyPassword("admin123", "plaintext")).toBe(false);
      expect(verifyPassword("admin123", "bcrypt$00$11")).toBe(false);
      expect(verifyPassword("admin123", "scrypt$nothex$00")).toBe(false);
      expect(verifyPassword("admin123", "scrypt$abc$00")).toBe(false);
      expect(verifyPassword("admin123", `scrypt$${"ab".repeat(16)}$${"cd".repeat(16)}`)).toBe(false);
    });
  });

  describe("Sessions & cookie parsing", () => {
    it("parses ebook_session token from Cookie headers accurately", () => {
      expect(parseSessionTokenFromCookieHeader(null)).toBeNull();
      expect(parseSessionTokenFromCookieHeader(undefined)).toBeNull();
      expect(parseSessionTokenFromCookieHeader("other=1; foo=bar")).toBeNull();
      expect(parseSessionTokenFromCookieHeader("ebook_session=")).toBeNull();
      expect(
        parseSessionTokenFromCookieHeader("theme=dark; ebook_session=abc123; other=1")
      ).toBe("abc123");
    });

    it("creates, resolves, deletes, and expires sessions cleanly", () => {
      const db = getDb();
      const user = seedUser("reader1", "读者一", "reader123", "USER", "ACTIVE");
      const { token, expiresAt } = createSession(user.id, db);

      expect(token).toMatch(/^[0-9a-f]{64}$/);
      const deltaMs = new Date(expiresAt).getTime() - Date.now();
      expect(deltaMs).toBeGreaterThan((SESSION_TTL_DAYS - 1) * 86400 * 1000);

      const resolved = getUserBySessionToken(token, db);
      expect(resolved?.id).toBe(user.id);
      expect(resolved?.username).toBe("reader1");

      deleteSession(token, db);
      expect(getUserBySessionToken(token, db)).toBeNull();
    });

    it("rejects and cleans up expired sessions", () => {
      const db = getDb();
      const user = seedUser("reader1", "读者一", "reader123");
      const { token } = createSession(user.id, db);

      const past = new Date(Date.now() - 60_000).toISOString();
      db.prepare("UPDATE sessions SET expires_at = ? WHERE id = ?").run(past, token);

      expect(getUserBySessionToken(token, db)).toBeNull();
      const remaining = db
        .prepare("SELECT COUNT(*) AS cnt FROM sessions WHERE id = ?")
        .get(token) as { cnt: number };
      expect(remaining.cnt).toBe(0);
    });

    it("rejects session tokens when user is DISABLED", () => {
      const db = getDb();
      const user = seedUser("reader1", "读者一", "reader123");
      const { token } = createSession(user.id, db);

      db.prepare("UPDATE users SET status = 'DISABLED' WHERE id = ?").run(user.id);
      expect(getUserBySessionToken(token, db)).toBeNull();
    });
  });

  describe("Auth route handlers & guards", () => {
    it("handles login, me, logout, disabled account rejection, and admin guard", async () => {
      const admin = seedUser("admin", "系统管理员", "admin123", "ADMIN", "ACTIVE");
      const reader = seedUser("reader1", "读者一", "reader123", "USER", "ACTIVE");
      seedUser("disabled_user", "已禁用用户", "reader123", "USER", "DISABLED");

      // Missing credentials -> 400
      const badReq = new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "", password: "" }),
      });
      expect((await loginPost(badReq)).status).toBe(400);

      // Wrong password -> 401
      const wrongReq = new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "reader1", password: "wrong" }),
      });
      expect((await loginPost(wrongReq)).status).toBe(401);

      // Disabled user -> 403
      const disabledReq = new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "disabled_user", password: "reader123" }),
      });
      const disabledRes = await loginPost(disabledReq);
      expect(disabledRes.status).toBe(403);
      expect(await disabledRes.json()).toEqual({ error: "账号已被禁用" });

      // Valid reader login -> 200 + cookie
      const readerLoginReq = new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "reader1", password: "reader123" }),
      });
      const readerLoginRes = await loginPost(readerLoginReq);
      expect(readerLoginRes.status).toBe(200);
      const readerBody = await readerLoginRes.json();
      expect(readerBody.user.id).toBe(reader.id);
      expect(readerBody.user.username).toBe("reader1");
      expect(readerBody.user).not.toHaveProperty("password_hash");

      const setCookieHeader = readerLoginRes.headers.get("set-cookie") ?? "";
      expect(setCookieHeader).toContain(`${SESSION_COOKIE_NAME}=`);
      expect(setCookieHeader).toContain("HttpOnly");
      expect(setCookieHeader).toMatch(/SameSite=Lax/i);
      expect(setCookieHeader).toContain("Path=/");

      const readerToken = parseSessionTokenFromCookieHeader(setCookieHeader.split(";")[0])!;
      expect(readerToken).toBeTruthy();

      // /api/auth/me without cookie -> 401
      const unauthMeRes = await meGet(new Request("http://localhost/api/auth/me"));
      expect(unauthMeRes.status).toBe(401);

      // /api/auth/me with valid cookie -> 200
      const readerMeRes = await meGet(
        new Request("http://localhost/api/auth/me", {
          headers: { cookie: cookieHeaderForToken(readerToken) },
        })
      );
      expect(readerMeRes.status).toBe(200);
      expect((await readerMeRes.json()).user.username).toBe("reader1");

      // requireApiUser / requireApiAdmin checks
      const readerReq = new Request("http://localhost/api/test", {
        headers: { cookie: cookieHeaderForToken(readerToken) },
      });
      const userCheck = await requireApiUser(readerReq);
      expect("user" in userCheck && userCheck.user.id === reader.id).toBe(true);

      const adminCheckForReader = await requireApiAdmin(readerReq);
      expect("errorResponse" in adminCheckForReader).toBe(true);
      if ("errorResponse" in adminCheckForReader) {
        expect(adminCheckForReader.errorResponse.status).toBe(403);
        expect(await adminCheckForReader.errorResponse.json()).toEqual({
          error: "需要管理员权限",
        });
      }

      // Logout invalidates session & clears cookie
      const logoutRes = await logoutPost(
        new Request("http://localhost/api/auth/logout", {
          method: "POST",
          headers: { cookie: cookieHeaderForToken(readerToken) },
        })
      );
      expect(logoutRes.status).toBe(200);
      expect(await logoutRes.json()).toEqual({ ok: true });
      expect(logoutRes.headers.get("set-cookie") ?? "").toContain("Max-Age=0");

      const meAfterLogout = await meGet(
        new Request("http://localhost/api/auth/me", {
          headers: { cookie: cookieHeaderForToken(readerToken) },
        })
      );
      expect(meAfterLogout.status).toBe(401);

      // Admin login passes requireApiAdmin
      const adminSession = createSession(admin.id);
      const adminReq = new Request("http://localhost/api/test", {
        headers: { cookie: cookieHeaderForToken(adminSession.token) },
      });
      const currentAdmin = await getCurrentUserFromRequest(adminReq);
      expect(currentAdmin?.id).toBe(admin.id);
      const adminCheck = await requireApiAdmin(adminReq);
      expect("user" in adminCheck && adminCheck.user.id === admin.id).toBe(true);
    });
  });

  describe("Three-tier book visibility & bidirectional permission operations", () => {
    it("enforces full PUBLIC / RESTRICTED / PRIVATE visibility matrix across all user roles", () => {
      const db = getDb();
      const admin = seedUser("admin", "管理员", "admin123", "ADMIN", "ACTIVE");
      const reader1 = seedUser("reader1", "读者一", "reader123", "USER", "ACTIVE");
      const reader2 = seedUser("reader2", "读者二", "reader123", "USER", "ACTIVE");
      const disabledAdmin = seedUser("admin_off", "停用管理员", "admin123", "ADMIN", "DISABLED");
      const disabledReader = seedUser("reader_off", "停用读者", "reader123", "USER", "DISABLED");

      const publicBook = seedBook("公开书籍", "PUBLIC");
      const restrictedBook = seedBook("受限书籍", "RESTRICTED");
      const privateBook = seedBook("私有书籍", "PRIVATE");

      // Grant restrictedBook only to reader1
      const finalAllowed = setBookAllowedUsers(
        restrictedBook.id,
        [reader1.id, reader1.id, -1, 0, 999999, 1.5],
        db
      );
      expect(finalAllowed).toEqual([reader1.id]);
      expect(listAllowedUserIdsForBook(restrictedBook.id, db)).toEqual([reader1.id]);

      // canUserAccessBook matrix
      expect(canUserAccessBook(admin, publicBook, db)).toBe(true);
      expect(canUserAccessBook(admin, restrictedBook, db)).toBe(true);
      expect(canUserAccessBook(admin, privateBook, db)).toBe(true);

      expect(canUserAccessBook(reader1, publicBook, db)).toBe(true);
      expect(canUserAccessBook(reader1, restrictedBook, db)).toBe(true);
      expect(canUserAccessBook(reader1, privateBook, db)).toBe(false);

      expect(canUserAccessBook(reader2, publicBook, db)).toBe(true);
      expect(canUserAccessBook(reader2, restrictedBook, db)).toBe(false);
      expect(canUserAccessBook(reader2, privateBook, db)).toBe(false);

      expect(canUserAccessBook(disabledAdmin, publicBook, db)).toBe(false);
      expect(canUserAccessBook(disabledAdmin, restrictedBook, db)).toBe(false);
      expect(canUserAccessBook(disabledAdmin, privateBook, db)).toBe(false);

      expect(canUserAccessBook(disabledReader, publicBook, db)).toBe(false);
      expect(canUserAccessBook(disabledReader, restrictedBook, db)).toBe(false);
      expect(canUserAccessBook(disabledReader, privateBook, db)).toBe(false);

      // canUserAccessBookById
      const byIdAllowed = canUserAccessBookById(reader1, restrictedBook.id, db);
      expect(byIdAllowed.allowed).toBe(true);
      expect(byIdAllowed.exists).toBe(true);
      expect(byIdAllowed.book?.id).toBe(restrictedBook.id);

      const byIdDenied = canUserAccessBookById(reader2, restrictedBook.id, db);
      expect(byIdDenied.allowed).toBe(false);
      expect(byIdDenied.exists).toBe(true);

      const byIdMissing = canUserAccessBookById(admin, 999999, db);
      expect(byIdMissing).toEqual({ allowed: false, exists: false, book: null });

      // getAccessibleBookIdsForUser
      expect(getAccessibleBookIdsForUser(admin, db)).toBeNull();
      expect(getAccessibleBookIdsForUser(disabledAdmin, db)).toEqual([]);
      expect(getAccessibleBookIdsForUser(disabledReader, db)).toEqual([]);
      expect(getAccessibleBookIdsForUser(reader1, db)).toEqual(
        [publicBook.id, restrictedBook.id].sort((a, b) => a - b)
      );
      expect(getAccessibleBookIdsForUser(reader2, db)).toEqual([publicBook.id]);

      // setBookAllowedUsers replaces old grants completely
      const replaced = setBookAllowedUsers(restrictedBook.id, [reader2.id], db);
      expect(replaced).toEqual([reader2.id]);
      expect(canUserAccessBook(reader1, restrictedBook, db)).toBe(false);
      expect(canUserAccessBook(reader2, restrictedBook, db)).toBe(true);
      expect(getAccessibleBookIdsForUser(reader1, db)).toEqual([publicBook.id]);
      expect(getAccessibleBookIdsForUser(reader2, db)).toEqual(
        [publicBook.id, restrictedBook.id].sort((a, b) => a - b)
      );
    });

    it("supports batch per-user book access updates and ignores non-RESTRICTED / invalid books", () => {
      const db = getDb();
      const reader1 = seedUser("reader1", "读者一", "reader123", "USER", "ACTIVE");

      const publicBook = seedBook("公开书籍", "PUBLIC");
      const restrictedA = seedBook("受限书籍A", "RESTRICTED");
      const restrictedB = seedBook("受限书籍B", "RESTRICTED");
      const privateBook = seedBook("私有书籍", "PRIVATE");

      // Only RESTRICTED existing books should be granted
      const res1 = setUserBookAccessBatch(
        reader1.id,
        [restrictedA.id, restrictedA.id, publicBook.id, privateBook.id, 999999],
        [],
        db
      );
      expect(res1).toEqual({ granted: 1, revoked: 0 });
      expect(listAllowedUserIdsForBook(restrictedA.id, db)).toEqual([reader1.id]);
      expect(listAllowedUserIdsForBook(publicBook.id, db)).toEqual([]);
      expect(listAllowedUserIdsForBook(privateBook.id, db)).toEqual([]);

      // Repeat grant is idempotent (0 new grants)
      const res2 = setUserBookAccessBatch(reader1.id, [restrictedA.id], [], db);
      expect(res2).toEqual({ granted: 0, revoked: 0 });

      // Grant B and revoke A in a single batch
      const res3 = setUserBookAccessBatch(
        reader1.id,
        [restrictedB.id],
        [restrictedA.id],
        db
      );
      expect(res3).toEqual({ granted: 1, revoked: 1 });
      expect(listAllowedUserIdsForBook(restrictedA.id, db)).toEqual([]);
      expect(listAllowedUserIdsForBook(restrictedB.id, db)).toEqual([reader1.id]);

      // Revoking non-existent row returns revoked: 0
      const res4 = setUserBookAccessBatch(reader1.id, [], [restrictedA.id], db);
      expect(res4).toEqual({ granted: 0, revoked: 0 });
    });
  });

  describe("Admin users API routes", () => {
    it("enforces admin authorization, CRUD validations, self-protection, and immediate session revocation", async () => {
      const db = getDb();
      const admin = seedUser("admin", "系统管理员", "admin123", "ADMIN", "ACTIVE");
      const reader = seedUser("reader1", "读者一", "reader123", "USER", "ACTIVE", "r1@example.com");

      const restrictedBook = seedBook("受限书籍", "RESTRICTED");
      const publicBook = seedBook("公开书籍", "PUBLIC");
      setBookAllowedUsers(restrictedBook.id, [reader.id], db);

      // Add shelf item for reader to verify shelfCount
      const ts = nowIso();
      db.prepare(
        "INSERT INTO shelf_items (user_id, book_id, status, added_at, updated_at) VALUES (?, ?, 'WANT_TO_READ', ?, ?)"
      ).run(reader.id, publicBook.id, ts, ts);

      const adminToken = createSession(admin.id, db).token;
      const readerToken = createSession(reader.id, db).token;

      // Regular user cannot access admin user routes (403)
      const forbiddenList = await adminUsersGet(
        new Request("http://localhost/api/admin/users", {
          headers: { cookie: cookieHeaderForToken(readerToken) },
        })
      );
      expect(forbiddenList.status).toBe(403);

      const adminHeaders = {
        cookie: cookieHeaderForToken(adminToken),
        "content-type": "application/json",
      };

      // POST validation errors
      const invalidUsernameRes = await adminUsersPost(
        new Request("http://localhost/api/admin/users", {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ username: "a b", displayName: "Test", password: "password" }),
        })
      );
      expect(invalidUsernameRes.status).toBe(400);

      const shortPasswordRes = await adminUsersPost(
        new Request("http://localhost/api/admin/users", {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({ username: "reader3", displayName: "Reader 3", password: "12345" }),
        })
      );
      expect(shortPasswordRes.status).toBe(400);

      // Duplicate username -> 409
      const dupRes = await adminUsersPost(
        new Request("http://localhost/api/admin/users", {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({
            username: "reader1",
            displayName: "Duplicate",
            password: "password123",
          }),
        })
      );
      expect(dupRes.status).toBe(409);

      // Valid create -> 201
      const createRes = await adminUsersPost(
        new Request("http://localhost/api/admin/users", {
          method: "POST",
          headers: adminHeaders,
          body: JSON.stringify({
            username: "reader2",
            displayName: "读者二",
            email: "reader2@example.com",
            password: "password123",
          }),
        })
      );
      expect(createRes.status).toBe(201);
      const createdUser = (await createRes.json()).user;
      expect(createdUser.username).toBe("reader2");
      expect(createdUser.role).toBe("USER");
      expect(createdUser.status).toBe("ACTIVE");

      // GET /api/admin/users ordered by id ASC with counts
      const listRes = await adminUsersGet(
        new Request("http://localhost/api/admin/users", { headers: adminHeaders })
      );
      expect(listRes.status).toBe(200);
      const listBody = await listRes.json();
      expect(listBody.users.map((u: { username: string }) => u.username)).toEqual([
        "admin",
        "reader1",
        "reader2",
      ]);
      expect(listBody.users[1].grantedRestrictedCount).toBe(1);
      expect(listBody.users[1].shelfCount).toBe(1);
      expect(listBody.users[2].grantedRestrictedCount).toBe(0);
      expect(listBody.users[2].shelfCount).toBe(0);

      // GET /api/admin/users/[id]
      const detailRes = await adminUserGet(
        new Request(`http://localhost/api/admin/users/${reader.id}`, {
          headers: adminHeaders,
        }),
        { params: Promise.resolve({ id: String(reader.id) }) }
      );
      expect(detailRes.status).toBe(200);
      const detailBody = await detailRes.json();
      expect(detailBody.user.id).toBe(reader.id);
      expect(detailBody.grantedBookIds).toEqual([restrictedBook.id]);

      // PATCH self-disable or self-demote -> 400 safety guard
      const selfDisableRes = await adminUserPatch(
        new Request(`http://localhost/api/admin/users/${admin.id}`, {
          method: "PATCH",
          headers: adminHeaders,
          body: JSON.stringify({ status: "DISABLED" }),
        }),
        { params: Promise.resolve({ id: String(admin.id) }) }
      );
      expect(selfDisableRes.status).toBe(400);
      expect(await selfDisableRes.json()).toEqual({
        error: "不能禁用或降级当前登录的管理员账号",
      });

      const selfDemoteRes = await adminUserPatch(
        new Request(`http://localhost/api/admin/users/${admin.id}`, {
          method: "PATCH",
          headers: adminHeaders,
          body: JSON.stringify({ role: "USER" }),
        }),
        { params: Promise.resolve({ id: String(admin.id) }) }
      );
      expect(selfDemoteRes.status).toBe(400);
      expect(await selfDemoteRes.json()).toEqual({
        error: "不能禁用或降级当前登录的管理员账号",
      });

      // PATCH reader password & displayName
      const patchPwRes = await adminUserPatch(
        new Request(`http://localhost/api/admin/users/${reader.id}`, {
          method: "PATCH",
          headers: adminHeaders,
          body: JSON.stringify({ displayName: "读者一号", password: "newpass99" }),
        }),
        { params: Promise.resolve({ id: String(reader.id) }) }
      );
      expect(patchPwRes.status).toBe(200);
      expect((await patchPwRes.json()).user.displayName).toBe("读者一号");

      // New password works for login
      const newLoginRes = await loginPost(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "reader1", password: "newpass99" }),
        })
      );
      expect(newLoginRes.status).toBe(200);

      // Disabling reader immediately revokes active sessions
      expect(getUserBySessionToken(readerToken, db)?.id).toBe(reader.id);
      const disableReaderRes = await adminUserPatch(
        new Request(`http://localhost/api/admin/users/${reader.id}`, {
          method: "PATCH",
          headers: adminHeaders,
          body: JSON.stringify({ status: "DISABLED" }),
        }),
        { params: Promise.resolve({ id: String(reader.id) }) }
      );
      expect(disableReaderRes.status).toBe(200);
      expect(getUserBySessionToken(readerToken, db)).toBeNull();

      // DELETE self -> 400
      const deleteSelfRes = await adminUserDelete(
        new Request(`http://localhost/api/admin/users/${admin.id}`, {
          method: "DELETE",
          headers: adminHeaders,
        }),
        { params: Promise.resolve({ id: String(admin.id) }) }
      );
      expect(deleteSelfRes.status).toBe(400);

      // DELETE reader cascades sessions, book_user_access, shelf_items
      const deleteReaderRes = await adminUserDelete(
        new Request(`http://localhost/api/admin/users/${reader.id}`, {
          method: "DELETE",
          headers: adminHeaders,
        }),
        { params: Promise.resolve({ id: String(reader.id) }) }
      );
      expect(deleteReaderRes.status).toBe(200);
      expect(await deleteReaderRes.json()).toEqual({ ok: true });

      expect(listAllowedUserIdsForBook(restrictedBook.id, db)).toEqual([]);
      const remainingSessions = db
        .prepare("SELECT COUNT(*) AS cnt FROM sessions WHERE user_id = ?")
        .get(reader.id) as { cnt: number };
      expect(remainingSessions.cnt).toBe(0);
      const remainingShelf = db
        .prepare("SELECT COUNT(*) AS cnt FROM shelf_items WHERE user_id = ?")
        .get(reader.id) as { cnt: number };
      expect(remainingShelf.cnt).toBe(0);
    });
  });

  it("supports self-registration with validation, duplicate rejection, forced USER role, and auto-login cookie", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ebook-register-"));
    const dbPath = path.join(tmpDir, "register.db");
    const prevDbEnv = process.env.DATABASE_PATH;
    process.env.DATABASE_PATH = dbPath;

    try {
      const db = getDb(dbPath);

      // Invalid username -> 400
      const badUsernameRes = await registerPost(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: "a!",
            displayName: "测试用户",
            password: "secret123",
            confirmPassword: "secret123",
          }),
        })
      );
      expect(badUsernameRes.status).toBe(400);

      // Short password -> 400
      const shortPwRes = await registerPost(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: "new_reader",
            displayName: "测试用户",
            password: "123",
            confirmPassword: "123",
          }),
        })
      );
      expect(shortPwRes.status).toBe(400);

      // Password mismatch -> 400
      const mismatchRes = await registerPost(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: "new_reader",
            displayName: "测试用户",
            password: "secret123",
            confirmPassword: "secret999",
          }),
        })
      );
      expect(mismatchRes.status).toBe(400);

      // Valid registration (even if client injects role: 'ADMIN', must stay USER)
      const okRes = await registerPost(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: "new_reader",
            displayName: "清风读者",
            email: "new_reader@example.com",
            password: "secret123",
            confirmPassword: "secret123",
            role: "ADMIN",
          }),
        })
      );
      expect(okRes.status).toBe(201);
      const okBody = await okRes.json();
      expect(okBody.user.username).toBe("new_reader");
      expect(okBody.user.displayName).toBe("清风读者");
      expect(okBody.user.role).toBe("USER");
      expect(okBody.user.status).toBe("ACTIVE");

      const token = parseSessionTokenFromCookieHeader(
        okRes.headers.get("set-cookie")
      );
      expect(token).toBeTruthy();
      const sessionUser = getUserBySessionToken(token!, db);
      expect(sessionUser?.username).toBe("new_reader");
      expect(sessionUser?.role).toBe("USER");

      // Duplicate username -> 409
      const dupRes = await registerPost(
        new Request("http://localhost/api/auth/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: "new_reader",
            displayName: "重名用户",
            password: "secret123",
            confirmPassword: "secret123",
          }),
        })
      );
      expect(dupRes.status).toBe(409);

      // Registered user can log in with their password
      const loginRes = await loginPost(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            username: "new_reader",
            password: "secret123",
          }),
        })
      );
      expect(loginRes.status).toBe(200);

      // Direct helper also rejects bad email
      expect(() =>
        registerUser(
          {
            username: "bad_email_user",
            displayName: "邮箱测试",
            email: "not-an-email",
            password: "secret123",
          },
          db
        )
      ).toThrow("邮箱格式不正确");
    } finally {
      if (prevDbEnv === undefined) {
        delete process.env.DATABASE_PATH;
      } else {
        process.env.DATABASE_PATH = prevDbEnv;
      }
      resetDbForPath(dbPath);
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
