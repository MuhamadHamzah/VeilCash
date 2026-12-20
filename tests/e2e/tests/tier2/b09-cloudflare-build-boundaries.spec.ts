import { test, expect } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { getConfig, hasLiveWebBuild, isDryRun } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import { startStaticServer } from "../../src/helpers/static-server";

const STATIC_ROUTES = ["/", "/create", "/claim", "/escrow", "/verify"] as const;

function findVercelArtifacts(dir: string): string[] {
  const hits: string[] = [];
  const skipDirs = new Set(["node_modules", ".git", ".next", "target", "playwright-report"]);

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const lower = entry.name.toLowerCase();
    if (
      lower === "vercel.json" ||
      lower === ".vercel" ||
      lower === ".vercelignore" ||
      lower.startsWith("vercel.")
    ) {
      hits.push(full);
    }
    if (entry.isDirectory()) {
      hits.push(...findVercelArtifacts(full));
    }
  }
  return hits;
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe(
  "B09: Cloudflare Pages Build & Zero-Vercel Boundaries",
  { tag: ["@tier2", "@f09"] },
  () => {
    test("[T2-F09] enforces zero Vercel configuration files, directories, scripts, or dependencies", () => {
      const cfg = getConfig();
      const vercelFiles = findVercelArtifacts(cfg.rootDir);
      expect(vercelFiles).toEqual([]);

      for (const pkgPath of [
        path.join(cfg.rootDir, "package.json"),
        path.join(cfg.webDir, "package.json"),
      ]) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as {
          scripts?: Record<string, string>;
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        };
        const allDeps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        for (const dep of Object.keys(allDeps)) {
          expect(dep.toLowerCase()).not.toContain("vercel");
        }
        for (const [scriptName, scriptCmd] of Object.entries(pkg.scripts ?? {})) {
          expect(scriptName.toLowerCase()).not.toContain("vercel");
          expect(scriptCmd.toLowerCase()).not.toContain("vercel");
        }
      }
    });

    test("[T2-F09] validates Next.js static export config, wrangler.toml, and absence of /api/ routes", () => {
      const cfg = getConfig();
      const wranglerPath = path.join(cfg.rootDir, "wrangler.toml");
      expect(fs.existsSync(wranglerPath)).toBe(true);
      const wranglerToml = fs.readFileSync(wranglerPath, "utf8");
      expect(wranglerToml).toMatch(/pages_build_output_dir\s*=\s*"web\/out"/);

      const nextConfigPath = path.join(cfg.webDir, "next.config.ts");
      expect(fs.existsSync(nextConfigPath)).toBe(true);
      const nextConfig = fs.readFileSync(nextConfigPath, "utf8");
      expect(nextConfig).toMatch(/output\s*:\s*["']export["']/);
      expect(nextConfig).toMatch(/unoptimized\s*:\s*true/);

      const webApiDir = path.join(cfg.webDir, "src", "app", "api");
      expect(fs.existsSync(webApiDir)).toBe(false);

      if (isDryRun()) {
        return;
      }

      expect(hasLiveWebBuild(cfg)).toBe(true);
      expect(fs.existsSync(path.join(cfg.webOutDir, "api"))).toBe(false);
    });

    test("[T2-F09] serves all 5 static routes and rejects path traversal and missing routes", async () => {
      if (isDryRun()) {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
        let closeServer: (() => Promise<void>) | undefined;
        try {
          fs.writeFileSync(path.join(tmpOut, "index.html"), "<html><body>Home</body></html>", "utf8");
          for (const route of ["/create", "/claim", "/escrow", "/verify"]) {
            const dir = path.join(tmpOut, route.slice(1));
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(
              path.join(dir, "index.html"),
              `<html><body>${route}</body></html>`,
              "utf8",
            );
          }
          fs.writeFileSync(path.join(tmpOut, "404.html"), "<html><body>Not Found</body></html>", "utf8");

          const srv = await startStaticServer(tmpOut, 0);
          closeServer = srv.close;

          for (const route of STATIC_ROUTES) {
            const res = await fetch(`${srv.url}${route}`);
            expect(res.status).toBe(200);
            expect(res.headers.get("content-type")).toContain("text/html");
          }

          const missingRes = await fetch(`${srv.url}/nonexistent-route`);
          expect(missingRes.status).toBe(404);

          const rawStatus = (rawPath: string): Promise<number> =>
            new Promise((resolve, reject) => {
              const u = new URL(srv.url);
              const req = http.request(
                { hostname: u.hostname, port: Number(u.port), path: rawPath, method: "GET" },
                (res) => {
                  res.resume();
                  resolve(res.statusCode ?? 0);
                },
              );
              req.on("error", reject);
              req.end();
            });

          expect(await rawStatus("/../package.json")).toBe(403);
          expect(await rawStatus("/%2e%2e/package.json")).toBe(403);
        } finally {
          if (closeServer) {
            await closeServer();
          }
          fs.rmSync(tmpOut, { recursive: true, force: true });
        }
        return;
      }

      const { webUrl } = requireLiveContext();
      for (const route of STATIC_ROUTES) {
        const res = await fetch(`${webUrl.replace(/\/+$/, "")}${route}`);
        expect(res.status, `Expected HTTP 200 for ${route}`).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/html");
      }

      const missingRes = await fetch(`${webUrl.replace(/\/+$/, "")}/nonexistent-e2e-route`);
      expect(missingRes.status).toBe(404);
    });

    test("[T2-F09] verifies ZK circuit .wasm, .zkey, and verification_key.json availability and MIME types", async () => {
      const cfg = getConfig();

      if (isDryRun()) {
        const wasmSrc = path.join(
          cfg.rootDir,
          "circuits",
          "build",
          "veilcash_note_js",
          "veilcash_note.wasm",
        );
        const zkeySrc = path.join(cfg.rootDir, "circuits", "build", "veilcash_note_final.zkey");
        const vkSrc = path.join(cfg.rootDir, "circuits", "build", "verification_key.json");

        expect(fs.statSync(wasmSrc).size).toBeGreaterThan(10_000);
        expect(fs.statSync(zkeySrc).size).toBeGreaterThan(10_000);
        expect(fs.statSync(vkSrc).size).toBeGreaterThan(100);

        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
        let closeServer: (() => Promise<void>) | undefined;
        try {
          const circuitsDir = path.join(tmpOut, "circuits");
          fs.mkdirSync(circuitsDir, { recursive: true });
          fs.writeFileSync(path.join(circuitsDir, "veilcash_note.wasm"), Buffer.from([0x00, 0x61, 0x73, 0x6d]));
          fs.writeFileSync(path.join(circuitsDir, "veilcash_note_final.zkey"), Buffer.from([0x01, 0x02]));
          fs.writeFileSync(path.join(circuitsDir, "verification_key.json"), '{"protocol":"groth16"}', "utf8");

          const srv = await startStaticServer(tmpOut, 0);
          closeServer = srv.close;

          const wasmRes = await fetch(`${srv.url}/circuits/veilcash_note.wasm`);
          expect(wasmRes.status).toBe(200);
          expect(wasmRes.headers.get("content-type")).toBe("application/wasm");

          const zkeyRes = await fetch(`${srv.url}/circuits/veilcash_note_final.zkey`);
          expect(zkeyRes.status).toBe(200);
          expect(zkeyRes.headers.get("content-type")).toBe("application/octet-stream");

          const vkRes = await fetch(`${srv.url}/circuits/verification_key.json`);
          expect(vkRes.status).toBe(200);
          expect(vkRes.headers.get("content-type")).toContain("application/json");
        } finally {
          if (closeServer) {
            await closeServer();
          }
          fs.rmSync(tmpOut, { recursive: true, force: true });
        }
        return;
      }

      const { webUrl } = requireLiveContext();
      const base = webUrl.replace(/\/+$/, "");

      const wasmRes = await fetch(`${base}/circuits/veilcash_note.wasm`);
      expect(wasmRes.status, "web/out/circuits/veilcash_note.wasm must exist").toBe(200);
      expect(wasmRes.headers.get("content-type")).toContain("application/wasm");
      expect((await wasmRes.arrayBuffer()).byteLength).toBeGreaterThan(10_000);

      const zkeyRes = await fetch(`${base}/circuits/veilcash_note_final.zkey`);
      expect(zkeyRes.status, "web/out/circuits/veilcash_note_final.zkey must exist").toBe(200);
      expect((await zkeyRes.arrayBuffer()).byteLength).toBeGreaterThan(10_000);

      const vkRes = await fetch(`${base}/circuits/verification_key.json`);
      expect(vkRes.status, "web/out/circuits/verification_key.json must exist").toBe(200);
      const vk = (await vkRes.json()) as { protocol?: string; nPublic?: number };
      expect(vk.protocol).toBe("groth16");
      expect(vk.nPublic).toBe(7);
    });

    test("[T2-F09] visits all 5 static routes in headless Chromium with zero runtime errors", async ({
      page,
    }) => {
      if (isDryRun()) {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
        let closeServer: (() => Promise<void>) | undefined;
        try {
          fs.writeFileSync(
            path.join(tmpOut, "index.html"),
            "<!doctype html><html><body><main><h1>VeilCash</h1></main></body></html>",
            "utf8",
          );
          for (const route of ["/create", "/claim", "/escrow", "/verify"]) {
            const dir = path.join(tmpOut, route.slice(1));
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(
              path.join(dir, "index.html"),
              `<!doctype html><html><body><main><h1>${route}</h1></main></body></html>`,
              "utf8",
            );
          }

          const srv = await startStaticServer(tmpOut, 0);
          closeServer = srv.close;
          const sentinels = attachErrorSentinels(page);
          for (const route of STATIC_ROUTES) {
            await gotoRoute(page, srv.url, route);
            await expect(page.locator("main h1")).toBeVisible();
          }
          sentinels.assertNoErrors();
        } finally {
          if (closeServer) {
            await closeServer();
          }
          fs.rmSync(tmpOut, { recursive: true, force: true });
        }
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      for (const route of STATIC_ROUTES) {
        await gotoRoute(page, webUrl, route);
        await expect(page.locator("main").first()).toBeVisible();
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F09] preserves client-side #fragment across static route loads and /claim/ trailing slashes", async ({
      page,
    }) => {
      const testHash = "#v=1&test=fragment-preserve";

      if (isDryRun()) {
        const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
        let closeServer: (() => Promise<void>) | undefined;
        try {
          const claimDir = path.join(tmpOut, "claim");
          fs.mkdirSync(claimDir, { recursive: true });
          fs.writeFileSync(
            path.join(claimDir, "index.html"),
            "<!doctype html><html><body><div id='h'></div><script>document.getElementById('h').textContent=location.hash;</script></body></html>",
            "utf8",
          );
          const srv = await startStaticServer(tmpOut, 0);
          closeServer = srv.close;

          const sentinels = attachErrorSentinels(page);
          await gotoRoute(page, srv.url, `/claim${testHash}`);
          await expect(page.locator("#h")).toHaveText(testHash);
          await gotoRoute(page, srv.url, `/claim/${testHash}`);
          await expect(page.locator("#h")).toHaveText(testHash);
          sentinels.assertNoErrors();
        } finally {
          if (closeServer) {
            await closeServer();
          }
          fs.rmSync(tmpOut, { recursive: true, force: true });
        }
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, `/claim${testHash}`);
      expect(await page.evaluate(() => window.location.hash)).toBe(testHash);
      await gotoRoute(page, webUrl, `/claim/${testHash}`);
      expect(await page.evaluate(() => window.location.hash)).toBe(testHash);
      sentinels.assertNoErrors();
    });
  },
);
