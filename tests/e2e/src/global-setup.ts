import path from "node:path";
import type { FullConfig } from "@playwright/test";
import { getConfig, hasLiveWebBuild, isDryRun } from "./config";
import { startStaticServer, type StaticServerHandle } from "./helpers/static-server";

declare global {
  // eslint-disable-next-line no-var
  var __veilcashStaticServer: StaticServerHandle | undefined;
}

export default async function globalSetup(_config: FullConfig): Promise<void> {
  if (isDryRun() || process.env.VEILCASH_WEB_URL?.trim()) {
    return;
  }

  const cfg = getConfig();
  if (hasLiveWebBuild(cfg)) {
    const server = await startStaticServer(cfg.webOutDir, 0);
    globalThis.__veilcashStaticServer = server;
    process.env.VEILCASH_WEB_URL = server.url;
    return;
  }

  const argvText = process.argv.join(" ");
  const isSmokeOnly =
    argvText.includes("smoke-infra.spec.ts") || argvText.includes("@smoke");
  if (isSmokeOnly) {
    return;
  }

  throw new Error(
    `Missing live web build and VEILCASH_WEB_URL.\n` +
      `Expected VEILCASH_WEB_OUT_DIR index at: ${path.join(cfg.webOutDir, "index.html")}\n` +
      `Either build the Next.js static export (web/out) or set VEILCASH_WEB_URL, or run with VEILCASH_DRY_RUN=1 / --dry-run.`,
  );
}
