import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "@playwright/test";
import { isDryRun, sortChromiumDirsDescending } from "./src/config";

function resolveExecutablePath(): string | undefined {
  const explicit = process.env.VEILCASH_PLAYWRIGHT_EXECUTABLE?.trim();
  if (explicit) {
    if (!fs.existsSync(explicit)) {
      throw new Error(
        `VEILCASH_PLAYWRIGHT_EXECUTABLE is set to "${explicit}", but the file does not exist.`,
      );
    }
    return explicit;
  }

  const localAppData = process.env.LOCALAPPDATA?.trim();
  if (localAppData) {
    const msPlaywrightDir = path.join(localAppData, "ms-playwright");
    const preferred = path.join(msPlaywrightDir, "chromium-1255", "chrome-win64", "chrome.exe");
    if (fs.existsSync(preferred)) {
      return preferred;
    }

    if (fs.existsSync(msPlaywrightDir)) {
      const entries = fs.readdirSync(msPlaywrightDir, { withFileTypes: true });
      const dirNames = entries.filter((e) => e.isDirectory()).map((e) => e.name);
      const chromiumDirs = sortChromiumDirsDescending(dirNames, "chromium-");

      for (const dir of chromiumDirs) {
        const candidate = path.join(msPlaywrightDir, dir, "chrome-win64", "chrome.exe");
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }

      const headlessDirs = sortChromiumDirsDescending(dirNames, "chromium_headless_shell-");

      for (const dir of headlessDirs) {
        const candidate = path.join(
          msPlaywrightDir,
          dir,
          "chrome-headless-shell-win64",
          "chrome-headless-shell.exe",
        );
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }

  return undefined;
}

const executablePath = resolveExecutablePath();
const dryRun = isDryRun();

export default defineConfig({
  testDir: "./tests",
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  retries: 0,
  workers: dryRun ? undefined : 1,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
    ["json", { outputFile: "playwright-results.json" }],
  ],
  globalSetup: "./src/global-setup.ts",
  globalTeardown: "./src/global-teardown.ts",
  use: {
    browserName: "chromium",
    headless: true,
    launchOptions: executablePath ? { executablePath } : undefined,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
