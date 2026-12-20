import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getConfig,
  hasLiveWebBuild,
  isDryRun,
  type VeilCashE2EConfig,
} from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import { startStaticServer } from "../../src/helpers/static-server";

const REQUIRED_ROUTES = ["/", "/create", "/claim", "/escrow", "/verify"] as const;

function requireLiveContext(): { webUrl: string; cfg: VeilCashE2EConfig } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe("F09: Cloudflare Pages Static Export & Zero-Vercel Build", { tag: ["@tier1", "@f09"] }, () => {
  test("[T1-F09] enforces zero Vercel configuration files and valid Cloudflare Pages wrangler.toml", () => {
    const cfg = getConfig();
    const forbiddenVercelPaths = [
      path.join(cfg.rootDir, "vercel.json"),
      path.join(cfg.rootDir, ".vercel"),
      path.join(cfg.webDir, "vercel.json"),
      path.join(cfg.webDir, ".vercel"),
    ];
    for (const p of forbiddenVercelPaths) {
      expect(fs.existsSync(p), `Forbidden Vercel artifact found: ${p}`).toBe(false);
    }

    const rootWrangler = path.join(cfg.rootDir, "wrangler.toml");
    const webWrangler = path.join(cfg.webDir, "wrangler.toml");
    const wranglerPath = fs.existsSync(rootWrangler) ? rootWrangler : webWrangler;
    expect(fs.existsSync(wranglerPath), "Missing wrangler.toml for Cloudflare Pages").toBe(true);

    const wranglerToml = fs.readFileSync(wranglerPath, "utf8");
    expect(wranglerToml).toMatch(/pages_build_output_dir\s*=\s*"web\/out"/);
  });

  test("[T1-F09] verifies Next.js static export configuration (output: 'export', unoptimized images)", () => {
    const cfg = getConfig();
    const nextConfigCandidates = [
      path.join(cfg.webDir, "next.config.ts"),
      path.join(cfg.webDir, "next.config.mjs"),
      path.join(cfg.webDir, "next.config.js"),
    ];
    const nextConfigPath = nextConfigCandidates.find((p) => fs.existsSync(p));
    expect(nextConfigPath, "Missing web/next.config.{ts,mjs,js}").toBeTruthy();

    const nextConfigText = fs.readFileSync(nextConfigPath!, "utf8");
    expect(nextConfigText).toMatch(/output\s*:\s*["']export["']/);
    expect(nextConfigText).toMatch(/unoptimized\s*:\s*true/);

    const webPkgPath = path.join(cfg.webDir, "package.json");
    expect(fs.existsSync(webPkgPath)).toBe(true);
    const webPkg = JSON.parse(fs.readFileSync(webPkgPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const allDeps = {
      ...(webPkg.dependencies ?? {}),
      ...(webPkg.devDependencies ?? {}),
    };
    expect(Object.keys(allDeps).some((d) => d.includes("vercel"))).toBe(false);

    const tsconfigPath = path.join(cfg.webDir, "tsconfig.json");
    expect(fs.existsSync(tsconfigPath)).toBe(true);
    const webTsconfig = JSON.parse(fs.readFileSync(tsconfigPath, "utf8")) as {
      compilerOptions?: { noEmit?: boolean; strict?: boolean };
    };
    expect(webTsconfig.compilerOptions?.noEmit).toBe(true);
    expect(webTsconfig.compilerOptions?.strict).toBe(true);
  });

  test("[T1-F09] serves all static routes (/, /create, /claim, /escrow, /verify) with HTTP 200 and zero runtime errors", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(path.join(tmpOut, "index.html"), "<!doctype html><html><body><main><h1>Home</h1></main></body></html>", "utf8");
        for (const r of ["create", "claim", "escrow", "verify"]) {
          fs.mkdirSync(path.join(tmpOut, r), { recursive: true });
          fs.writeFileSync(
            path.join(tmpOut, r, "index.html"),
            `<!doctype html><html><body><main><h1>${r}</h1></main></body></html>`,
            "utf8",
          );
        }
        const srv = await startStaticServer(tmpOut, 0);
        closeServer = srv.close;

        const sentinels = attachErrorSentinels(page);
        for (const route of REQUIRED_ROUTES) {
          const res = await fetch(`${srv.url}${route}`);
          expect(res.status).toBe(200);
          await gotoRoute(page, srv.url, route);
          await expect(page.locator("main").first()).toBeVisible();
        }
        const missing = await fetch(`${srv.url}/nonexistent-route`);
        expect(missing.status).toBe(404);
        sentinels.assertNoErrors();
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpOut, { recursive: true, force: true });
      }
      return;
    }

    const { webUrl, cfg } = requireLiveContext();
    if (!process.env.VEILCASH_WEB_URL) {
      expect(hasLiveWebBuild(cfg), "web/out/index.html must exist for live static route checks").toBe(
        true,
      );
    }

    const sentinels = attachErrorSentinels(page);
    for (const route of REQUIRED_ROUTES) {
      await gotoRoute(page, webUrl, route);
      await expect(page.locator("main, h1").first()).toBeVisible();
    }
    sentinels.assertNoErrors();
  });

  test("[T1-F09] serves static JS/CSS/WASM/zkey assets cleanly without server-side API dependencies", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.mkdirSync(path.join(tmpOut, "circuits"), { recursive: true });
        fs.writeFileSync(path.join(tmpOut, "index.html"), "<html></html>", "utf8");
        fs.writeFileSync(path.join(tmpOut, "app.js"), "console.log('ok');", "utf8");
        fs.writeFileSync(path.join(tmpOut, "circuits", "note.wasm"), Buffer.from([0x00, 0x61, 0x73, 0x6d]));
        fs.writeFileSync(path.join(tmpOut, "circuits", "note.zkey"), Buffer.from([0x01, 0x02]));

        const srv = await startStaticServer(tmpOut, 0);
        closeServer = srv.close;

        const jsRes = await fetch(`${srv.url}/app.js`);
        expect(jsRes.status).toBe(200);
        expect(jsRes.headers.get("cache-control")).toBe("no-store");
        expect(jsRes.headers.get("content-type")).toBe("application/javascript; charset=utf-8");

        const wasmRes = await fetch(`${srv.url}/circuits/note.wasm`);
        expect(wasmRes.status).toBe(200);
        expect(wasmRes.headers.get("content-type")).toBe("application/wasm");

        const zkeyRes = await fetch(`${srv.url}/circuits/note.zkey`);
        expect(zkeyRes.status).toBe(200);
        expect(zkeyRes.headers.get("content-type")).toBe("application/octet-stream");
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpOut, { recursive: true, force: true });
      }
      return;
    }

    const { webUrl, cfg } = requireLiveContext();
    expect(fs.existsSync(path.join(cfg.webOutDir, "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(cfg.webOutDir, "_next", "static"))).toBe(true);
    expect(fs.existsSync(path.join(cfg.webOutDir, "api"))).toBe(false);

    const wasmRes = await page.request.get(`${webUrl}/circuits/veilcash_note.wasm`);
    expect(wasmRes.status()).toBe(200);
    expect(wasmRes.headers()["content-type"]).toContain("application/wasm");

    const zkeyRes = await page.request.get(`${webUrl}/circuits/veilcash_note_final.zkey`);
    expect(zkeyRes.status()).toBe(200);

    const vkRes = await page.request.get(`${webUrl}/circuits/verification_key.json`);
    expect(vkRes.status()).toBe(200);
  });

  test("[T1-F09] hydrates cleanly across desktop (1280x800) and mobile (390x844) viewports without overflow", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpOut, "index.html"),
          `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
           <body style="margin:0"><main style="max-width:100vw"><h1>VeilCash</h1></main></body></html>`,
          "utf8",
        );
        const srv = await startStaticServer(tmpOut, 0);
        closeServer = srv.close;

        const sentinels = attachErrorSentinels(page);
        for (const vp of [
          { width: 1280, height: 800 },
          { width: 390, height: 844 },
        ]) {
          await page.setViewportSize(vp);
          await gotoRoute(page, srv.url, "/");
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > window.innerWidth + 2,
          );
          expect(overflow).toBe(false);
        }
        sentinels.assertNoErrors();
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpOut, { recursive: true, force: true });
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    for (const vp of [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      for (const route of REQUIRED_ROUTES) {
        await gotoRoute(page, webUrl, route);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 2,
        );
        expect(overflow, `Horizontal overflow on ${route} at ${vp.width}x${vp.height}`).toBe(
          false,
        );
      }
    }
    sentinels.assertNoErrors();
  });
});
