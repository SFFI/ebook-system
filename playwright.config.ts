import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, chromium } from "@playwright/test";

function resolveFallbackExecutablePath(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  }

  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) {
      return undefined;
    }
  } catch {
    // ignore
  }

  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    (process.platform === "win32"
      ? path.join(
          process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
          "ms-playwright"
        )
      : path.join(os.homedir(), ".cache", "ms-playwright"));

  if (!fs.existsSync(cacheRoot)) return undefined;

  const entries = fs
    .readdirSync(cacheRoot)
    .filter((name) => name.startsWith("chromium-"))
    .sort()
    .reverse();

  const candidates = [
    ["chrome-win64", "chrome.exe"],
    ["chrome-linux64", "chrome"],
    ["chrome-linux", "chrome"],
    ["chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"],
  ];

  for (const dir of entries) {
    for (const rel of candidates) {
      const full = path.join(cacheRoot, dir, ...rel);
      if (fs.existsSync(full)) {
        return full;
      }
    }
  }

  return undefined;
}

const fallbackExecutablePath = resolveFallbackExecutablePath();
const e2ePort = Number(process.env.E2E_PORT || 3105);
const baseURL = process.env.E2E_BASE_URL || `http://127.0.0.1:${e2ePort}`;

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60000,
  reporter: [["list"]],
  use: {
    baseURL,
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    launchOptions: fallbackExecutablePath
      ? { executablePath: fallbackExecutablePath }
      : undefined,
  },
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npx.cmd tsx scripts/seed.ts --reset && npx.cmd next start -H 127.0.0.1 -p ${e2ePort}`,
        url: baseURL,
        reuseExistingServer: false,
        timeout: 90000,
        env: {
          ...process.env,
          DATABASE_PATH: path.resolve(process.cwd(), "data", "e2e.db"),
          PORT: String(e2ePort),
        },
      },
});
