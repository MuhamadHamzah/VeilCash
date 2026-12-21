import { test, expect } from "@playwright/test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { getConfig, isDryRun } from "../../src/config";
import {
  attachErrorSentinels,
  enableVirtualAuthenticator,
  gotoRoute,
} from "../../src/helpers/browser";
import { buildNoteLink, type NoteLinkPayload } from "../../src/helpers/note-link";
import { validateComplianceReceipt, type ComplianceReceipt } from "../../src/helpers/receipt";
import { startStaticServer } from "../../src/helpers/static-server";
import { checkContractExists, fundTestnetAccount } from "../../src/helpers/stellar-testnet";

const SAMPLE_G = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const UNDEPLOYED_C = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

const SAMPLE_NOTE: NoteLinkPayload = {
  version: 1,
  secret: "13".repeat(32),
  commitment: "14".repeat(32),
  leafIndex: 0,
  amountStroops: "10000000",
  totalClaims: 1,
  mode: "voucher",
  currency: "USD",
  localAmount: "1.00",
  escrowId: "",
  memo: "Onboarding boundary check",
};

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe(
  "B04: Seedless Onboarding (Cavos & Passkey Kit) Boundaries",
  { tag: ["@tier2", "@f04"] },
  () => {
    test("[T2-F04] falls back to self-funded or Passkey wallet when Cavos appId is unset or service is unreachable", async ({
      page,
    }) => {
      const cfg = getConfig();
      const envExamplePath = path.join(cfg.webDir, ".env.example");
      expect(fs.existsSync(envExamplePath)).toBe(true);
      const envExample = fs.readFileSync(envExamplePath, "utf8");
      expect(envExample).toMatch(/^NEXT_PUBLIC_CAVOS_APP_ID=\s*$/m);

      // Verify both EOA (G...) and smart-wallet (C...) recipients validate cleanly in receipt schema
      const baseReceipt: ComplianceReceipt = {
        version: 1,
        noteCommitment: "01".repeat(32),
        nullifierHash: "02".repeat(32),
        viewingTag: "03".repeat(32),
        merkleRoot: "04".repeat(32),
        amountUsdc: "1.00",
        localCurrency: "USD",
        localAmount: "1.00",
        mode: "voucher",
        recipient: SAMPLE_G,
        depositTxHash: "aa".repeat(32),
        claimTxHash: "bb".repeat(32),
        escrowId: null,
        network: "testnet",
        contractId: SAMPLE_C,
        issuedAt: "2026-12-20T12:00:00.000Z",
        proofVerified: true,
      };
      expect(validateComplianceReceipt(baseReceipt).valid).toBe(true);
      expect(validateComplianceReceipt({ ...baseReceipt, recipient: SAMPLE_C }).valid).toBe(true);

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await page.route("**/*cavos*", (route) => route.abort("failed"));

      const cleanupAuth = await enableVirtualAuthenticator(page);
      try {
        await gotoRoute(page, webUrl, buildNoteLink(webUrl, SAMPLE_NOTE));
        const fallbackBtn = page
          .getByRole("button", { name: /passkey|self[- ]?fund|fallback|wallet|cavos/i })
          .or(page.getByTestId("passkey-login-btn"))
          .first();
        await expect(fallbackBtn).toBeVisible();
        await fallbackBtn.click();
        await expect(
          page.getByText(/G[A-Z2-7]{55}|C[A-Z2-7]{55}|connected|ready|fallback/i).first(),
        ).toBeVisible({ timeout: 20_000 });
      } finally {
        await cleanupAuth();
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F04] handles aborted or cancelled Passkey WebAuthn virtual authenticator prompt gracefully", async ({
      page,
    }) => {
      if (isDryRun()) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
        let closeServer: (() => Promise<void>) | undefined;
        let cleanupCdp: (() => Promise<void>) | undefined;
        try {
          fs.writeFileSync(
            path.join(tmpDir, "index.html"),
            "<!doctype html><html><body><h1>WebAuthn Cancel Boundary</h1></body></html>",
            "utf8",
          );
          const srv = await startStaticServer(tmpDir, 0);
          closeServer = srv.close;

          const sentinels = attachErrorSentinels(page);
          const cdp = await page.context().newCDPSession(page);
          await cdp.send("WebAuthn.enable", { enableUI: false });
          const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
            options: {
              protocol: "ctap2",
              ctap2Version: "ctap2_1",
              transport: "internal",
              hasResidentKey: true,
              hasUserVerification: true,
              isUserVerified: false,
              automaticPresenceSimulation: false,
            },
          });
          cleanupCdp = async () => {
            await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }).catch(() => {});
            await cdp.send("WebAuthn.disable").catch(() => {});
            await cdp.detach().catch(() => {});
          };

          await gotoRoute(page, srv.url, "/");
          const result = await page.evaluate(async () => {
            try {
              await navigator.credentials.create({
                publicKey: {
                  challenge: new Uint8Array(32).fill(1),
                  rp: { name: "VeilCash", id: location.hostname },
                  user: {
                    id: new Uint8Array(16).fill(2),
                    name: "cancel@veilcash.pro",
                    displayName: "Cancel User",
                  },
                  pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                  timeout: 250,
                },
              });
              return { cancelled: false, name: null };
            } catch (err) {
              return {
                cancelled: true,
                name: err instanceof DOMException ? err.name : String(err),
              };
            }
          });
          expect(result.cancelled).toBe(true);
          expect(result.name).toMatch(/NotAllowedError|AbortError|Timeout/i);
          sentinels.assertNoErrors();
        } finally {
          if (cleanupCdp) {
            await cleanupCdp();
          }
          if (closeServer) {
            await closeServer();
          }
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await page.addInitScript(() => {
        if (navigator.credentials) {
          navigator.credentials.create = async () => {
            throw new DOMException("The operation was aborted by user", "NotAllowedError");
          };
        }
      });
      await gotoRoute(page, webUrl, buildNoteLink(webUrl, SAMPLE_NOTE));
      const passkeyBtn = page
        .getByRole("button", { name: /passkey|biometric|create passkey/i })
        .or(page.getByTestId("passkey-login-btn"))
        .first();
      await expect(passkeyBtn).toBeVisible();
      await passkeyBtn.click();
      await expect(
        page.getByText(/cancel|abort|denied|failed|retry|try again|fallback/i).first(),
      ).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F04] enforces localhost RP origin boundary vs 127.0.0.1 IP WebAuthn SecurityError rejection", async ({
      page,
    }) => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      let cleanupAuth: (() => Promise<void>) | undefined;

      try {
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          "<!doctype html><html><body><h1>RP Origin Boundary</h1></body></html>",
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;
        expect(srv.url).toMatch(/^http:\/\/localhost:\d+$/);

        const sentinels = attachErrorSentinels(page);
        cleanupAuth = await enableVirtualAuthenticator(page);

        // 1. Verify localhost succeeds
        await gotoRoute(page, srv.url, "/");
        const localhostRes = await page.evaluate(async () => {
          try {
            const cred = await navigator.credentials.create({
              publicKey: {
                challenge: new Uint8Array(32).fill(5),
                rp: { name: "VeilCash", id: location.hostname },
                user: { id: new Uint8Array(16).fill(6), name: "u@veilcash.pro", displayName: "U" },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                timeout: 5000,
              },
            });
            return { ok: Boolean(cred?.id), hostname: location.hostname, err: null };
          } catch (err) {
            return { ok: false, hostname: location.hostname, err: String(err) };
          }
        });
        expect(localhostRes.ok).toBe(true);
        expect(localhostRes.hostname).toBe("localhost");

        // 2. Verify raw 127.0.0.1 IP rejects WebAuthn with SecurityError
        const ipUrl = srv.url.replace("http://localhost:", "http://127.0.0.1:");
        await gotoRoute(page, ipUrl, "/");
        const ipRes = await page.evaluate(async () => {
          try {
            await navigator.credentials.create({
              publicKey: {
                challenge: new Uint8Array(32).fill(5),
                rp: { name: "VeilCash", id: location.hostname },
                user: { id: new Uint8Array(16).fill(6), name: "u@veilcash.pro", displayName: "U" },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                timeout: 5000,
              },
            });
            return { ok: true, name: null };
          } catch (err) {
            return {
              ok: false,
              name: err instanceof DOMException ? err.name : String(err),
            };
          }
        });
        expect(ipRes.ok).toBe(false);
        expect(ipRes.name).toMatch(/SecurityError/i);
        sentinels.assertNoErrors();
      } finally {
        if (cleanupAuth) {
          await cleanupAuth();
        }
        if (closeServer) {
          await closeServer();
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }

      if (!isDryRun()) {
        const { webUrl } = requireLiveContext();
        const hostname = new URL(webUrl).hostname;
        expect(hostname).not.toBe("127.0.0.1");
      }
    });

    test("[T2-F04] handles undeployed smart account address check without crashing claim flow", async ({
      page,
    }) => {
      expect(StrKey.isValidContract(UNDEPLOYED_C)).toBe(true);

      if (isDryRun()) {
        const mockRpc = http.createServer((_req, res) => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { entries: [], latestLedger: 99 } }));
        });
        await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
        try {
          const addr = mockRpc.address();
          if (!addr || typeof addr === "string") throw new Error("No mock address");
          const check = await checkContractExists(UNDEPLOYED_C, `http://127.0.0.1:${addr.port}`);
          expect(check.exists).toBe(false);
          expect(check.executableType).toBeNull();
        } finally {
          await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
        }
        return;
      }

      const { webUrl, cfg } = requireLiveContext();
      const check = await checkContractExists(UNDEPLOYED_C, cfg.rpcUrl);
      expect(check.exists).toBe(false);
      expect(check.executableType).toBeNull();

      const sentinels = attachErrorSentinels(page);
      const cleanupAuth = await enableVirtualAuthenticator(page);
      try {
        await gotoRoute(page, webUrl, buildNoteLink(webUrl, SAMPLE_NOTE));
        const passkeyBtn = page
          .getByRole("button", { name: /passkey|seedless|cavos|wallet/i })
          .or(page.getByTestId("passkey-login-btn"))
          .first();
        await expect(passkeyBtn).toBeVisible();
        await passkeyBtn.click();
        await expect(page.locator("main").first()).toBeVisible();
      } finally {
        await cleanupAuth();
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F04] rejects malformed WebAuthn RP config deterministically and fails fast on Friendbot 400", async ({
      page,
    }) => {
      // Invalid public key rejects synchronously
      await expect(fundTestnetAccount("GBAD_KEY")).rejects.toThrow(/Invalid Stellar/i);

      // Mock Friendbot 400 invalid key (< 1000ms) vs 400 createAccountAlreadyExist
      const mockFriendbot = http.createServer((req, res) => {
        const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        const addrParam = reqUrl.searchParams.get("addr") ?? "";
        if (addrParam === SAMPLE_G) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: 400,
              detail: "createAccountAlreadyExist",
            }),
          );
          return;
        }
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: 400, detail: "invalid key payload" }));
      });
      await new Promise<void>((resolve) => mockFriendbot.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockFriendbot.address();
        if (!addr || typeof addr === "string") throw new Error("No mock address");
        const mockUrl = `http://127.0.0.1:${addr.port}`;

        const already = await fundTestnetAccount(SAMPLE_G, mockUrl);
        expect(already).toEqual({
          funded: true,
          publicKey: SAMPLE_G,
          alreadyFunded: true,
          status: 400,
        });

        const fresh = Keypair.random().publicKey();
        const started = Date.now();
        await expect(fundTestnetAccount(fresh, mockUrl)).rejects.toThrow(/Friendbot failed \(400\)/);
        expect(Date.now() - started).toBeLessThan(1000);
      } finally {
        await new Promise<void>((resolve) => mockFriendbot.close(() => resolve()));
      }

      // Malformed WebAuthn RP ID / empty user handle rejects deterministically without browser crash
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      let cleanupAuth: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          "<!doctype html><html><body><h1>RP Mismatch Boundary</h1></body></html>",
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;

        const sentinels = attachErrorSentinels(page);
        cleanupAuth = await enableVirtualAuthenticator(page);
        await gotoRoute(page, srv.url, "/");
        const rpMismatch = await page.evaluate(async () => {
          try {
            await navigator.credentials.create({
              publicKey: {
                challenge: new Uint8Array(32).fill(9),
                rp: { name: "Evil", id: "evil.example.com" },
                user: { id: new Uint8Array(0), name: "", displayName: "" },
                pubKeyCredParams: [{ type: "public-key", alg: -7 }],
                timeout: 3000,
              },
            });
            return { rejected: false, name: null };
          } catch (err) {
            return {
              rejected: true,
              name: err instanceof DOMException ? err.name : String(err),
            };
          }
        });
        expect(rpMismatch.rejected).toBe(true);
        sentinels.assertNoErrors();
      } finally {
        if (cleanupAuth) {
          await cleanupAuth();
        }
        if (closeServer) {
          await closeServer();
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  },
);
