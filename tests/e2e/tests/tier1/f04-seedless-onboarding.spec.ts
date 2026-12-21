import { test, expect, type Page } from "@playwright/test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { getConfig, isDryRun, type VeilCashE2EConfig } from "../../src/config";
import {
  attachErrorSentinels,
  enableVirtualAuthenticator,
  gotoRoute,
} from "../../src/helpers/browser";
import { buildNoteLink, type NoteLinkPayload } from "../../src/helpers/note-link";
import { startStaticServer } from "../../src/helpers/static-server";
import { fundTestnetAccount } from "../../src/helpers/stellar-testnet";

const SAMPLE_SMART_WALLET_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

function makeSampleNote(): NoteLinkPayload {
  return {
    version: 1,
    secret: randomBn254Hex(),
    commitment: randomBn254Hex(),
    leafIndex: 0,
    amountStroops: "10000000",
    totalClaims: 1,
    mode: "voucher",
    currency: "USD",
    localAmount: "10.00",
    escrowId: "",
    memo: "Seedless claim",
  };
}

function requireLiveContext(): { webUrl: string; cfg: VeilCashE2EConfig } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

async function dismissPreloaderIfVisible(page: Page): Promise<void> {
  const preloader = page.getByRole("status", { name: "Loading VeilCash" });
  if (await preloader.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape").catch(() => {});
    await expect(preloader).toBeHidden({ timeout: 5_000 }).catch(() => {});
  }
}

test.describe("F04: Seedless Onboarding (Cavos & Passkey Kit)", { tag: ["@tier1", "@f04"] }, () => {
  test("[T1-F04] presents 1-click seedless onboarding options (Cavos & Passkey fallback) on /claim", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          "<!doctype html><html><body><h1>VeilCash Claim</h1></body></html>",
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;
        expect(srv.url).toMatch(/^http:\/\/localhost:\d+$/);

        const cleanup = await enableVirtualAuthenticator(page);
        try {
          const sentinels = attachErrorSentinels(page);
          await gotoRoute(page, srv.url, "/");
          expect(new URL(page.url()).hostname).toBe("localhost");
          sentinels.assertNoErrors();
        } finally {
          await cleanup();
        }
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/claim");

    const seedlessBtn = page
      .getByRole("button", { name: /cavos|passkey|seedless|sign in|connect|instant/i })
      .first();
    await expect(seedlessBtn).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F04] completes Passkey Kit / WebAuthn registration with CDP virtual authenticator", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      let cleanupAuth: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          "<!doctype html><html><body><h1>Passkey Test</h1></body></html>",
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;
        cleanupAuth = await enableVirtualAuthenticator(page);
        const sentinels = attachErrorSentinels(page);
        await gotoRoute(page, srv.url, "/");

        const regResult = await page.evaluate(async () => {
          const cred = await navigator.credentials.create({
            publicKey: {
              challenge: new Uint8Array(32).fill(11),
              rp: { name: "VeilCash", id: location.hostname },
              user: {
                id: new Uint8Array(16).fill(4),
                name: "f04@veilcash.pro",
                displayName: "F04 User",
              },
              pubKeyCredParams: [{ type: "public-key", alg: -7 }],
              authenticatorSelection: {
                authenticatorAttachment: "platform",
                residentKey: "required",
                userVerification: "required",
              },
              timeout: 10_000,
            },
          });
          return Boolean(cred && cred.id);
        });
        expect(regResult).toBe(true);
        sentinels.assertNoErrors();
      } finally {
        if (cleanupAuth) await cleanupAuth();
        if (closeServer) await closeServer();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return;
    }

    test.setTimeout(120_000);
    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    const cleanupAuth = await enableVirtualAuthenticator(page);
    try {
      const noteUrl = buildNoteLink(webUrl, makeSampleNote());
      await gotoRoute(page, webUrl, `/claim${new URL(noteUrl).hash}`);
      await dismissPreloaderIfVisible(page);

      const passkeyBtn = page.getByTestId("passkey-login-btn");
      await expect(passkeyBtn).toBeVisible();
      await passkeyBtn.click();

      const addrBadge = page.getByTestId("wallet-address");
      await expect(addrBadge).toBeVisible({ timeout: 60_000 });
      sentinels.assertNoErrors();
    } finally {
      await cleanupAuth();
    }
  });

  test("[T1-F04] supports Cavos 1-click onboarding or documented self-funded Testnet fallback", async ({
    page,
  }) => {
    if (isDryRun()) {
      const kp = Keypair.random();
      expect(StrKey.isValidEd25519PublicKey(kp.publicKey())).toBe(true);
      expect(StrKey.isValidContract(kp.publicKey())).toBe(false);
      expect(StrKey.isValidContract(SAMPLE_SMART_WALLET_C)).toBe(true);
      expect(StrKey.isValidEd25519PublicKey(SAMPLE_SMART_WALLET_C)).toBe(false);
      return;
    }

    test.setTimeout(120_000);
    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    const cleanupAuth = await enableVirtualAuthenticator(page);
    try {
      await gotoRoute(page, webUrl, `/claim${new URL(buildNoteLink(webUrl, makeSampleNote())).hash}`);
      await dismissPreloaderIfVisible(page);

      const cavosBtn = page.getByTestId("cavos-login-btn");
      await expect(cavosBtn).toBeVisible();
      await cavosBtn.click();

      const addrBadge = page.getByTestId("wallet-address");
      await expect(addrBadge).toBeVisible({ timeout: 60_000 });
      sentinels.assertNoErrors();
    } finally {
      await cleanupAuth();
    }
  });

  test("[T1-F04] authenticates returning user via WebAuthn assertion (navigator.credentials.get)", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      let cleanupAuth: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          "<!doctype html><html><body><h1>WebAuthn Assertion</h1></body></html>",
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;
        cleanupAuth = await enableVirtualAuthenticator(page);
        const sentinels = attachErrorSentinels(page);
        await gotoRoute(page, srv.url, "/");

        const result = await page.evaluate(async () => {
          const created = (await navigator.credentials.create({
            publicKey: {
              challenge: new Uint8Array(32).fill(1),
              rp: { name: "VeilCash", id: location.hostname },
              user: {
                id: new Uint8Array(16).fill(9),
                name: "returning@veilcash.pro",
                displayName: "Returning User",
              },
              pubKeyCredParams: [{ type: "public-key", alg: -7 }],
              authenticatorSelection: {
                authenticatorAttachment: "platform",
                residentKey: "required",
                userVerification: "required",
              },
              timeout: 10_000,
            },
          })) as PublicKeyCredential | null;
          if (!created) return { created: false, asserted: false };

          const asserted = (await navigator.credentials.get({
            publicKey: {
              challenge: new Uint8Array(32).fill(2),
              rpId: location.hostname,
              allowCredentials: [{ type: "public-key", id: created.rawId }],
              userVerification: "required",
              timeout: 10_000,
            },
          })) as PublicKeyCredential | null;

          return {
            created: Boolean(created.id),
            asserted: Boolean(asserted && asserted.id === created.id),
          };
        });

        expect(result).toEqual({ created: true, asserted: true });
        sentinels.assertNoErrors();
      } finally {
        if (cleanupAuth) await cleanupAuth();
        if (closeServer) await closeServer();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return;
    }

    test.setTimeout(120_000);
    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    const cleanupAuth = await enableVirtualAuthenticator(page);
    try {
      const noteUrl = buildNoteLink(webUrl, makeSampleNote());
      await gotoRoute(page, webUrl, `/claim${new URL(noteUrl).hash}`);
      await dismissPreloaderIfVisible(page);

      const passkeyBtn = page.getByTestId("passkey-login-btn");
      await passkeyBtn.click();

      const addrBadge = page.getByTestId("wallet-address");
      await expect(addrBadge).toBeVisible({ timeout: 60_000 });

      await page.reload({ waitUntil: "load" });
      await dismissPreloaderIfVisible(page);

      const reconnectVisible = await addrBadge.isVisible().catch(() => false);
      if (!reconnectVisible) {
        await passkeyBtn.click();
        await expect(addrBadge).toBeVisible({ timeout: 60_000 });
      }
      sentinels.assertNoErrors();
    } finally {
      await cleanupAuth();
    }
  });

  test("[T1-F04] provisions fresh Testnet receiver account via Friendbot when fallback wallet is created", async () => {
    if (isDryRun()) {
      const cfg = getConfig({} as NodeJS.ProcessEnv);
      expect(cfg.friendbotUrl).toBe("https://friendbot.stellar.org");

      await expect(fundTestnetAccount("INVALID_KEY")).rejects.toThrow(
        /Invalid Stellar Ed25519 public key/,
      );

      const mockFriendbot = http.createServer((req, res) => {
        if (req.url?.includes("addr=G")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ successful: true }));
          return;
        }
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ detail: "invalid address" }));
      });
      await new Promise<void>((resolve) => mockFriendbot.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockFriendbot.address();
        expect(addr && typeof addr !== "string").toBe(true);
        if (addr && typeof addr !== "string") {
          const kp = Keypair.random();
          const res = await fundTestnetAccount(kp.publicKey(), `http://127.0.0.1:${addr.port}`);
          expect(res).toEqual({
            funded: true,
            publicKey: kp.publicKey(),
            alreadyFunded: false,
            status: 200,
          });
        }
      } finally {
        await new Promise<void>((resolve) => mockFriendbot.close(() => resolve()));
      }
      return;
    }

    const { cfg } = requireLiveContext();
    const fresh = Keypair.random().publicKey();
    const funded = await fundTestnetAccount(fresh, cfg.friendbotUrl);
    expect(funded.funded).toBe(true);

    const horizonRes = await fetch(`${cfg.horizonUrl.replace(/\/+$/, "")}/accounts/${fresh}`);
    expect(horizonRes.status).toBe(200);
  });
});
