import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getConfig,
  hasDeployedContracts,
  isDryRun,
  type VeilCashE2EConfig,
} from "../../src/config";
import {
  attachErrorSentinels,
  enableVirtualAuthenticator,
  gotoRoute,
} from "../../src/helpers/browser";
import {
  BN254_FR_MODULUS,
  buildNoteLink,
  isValidBn254Hex,
  parseNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import {
  assertNoSenderLeak,
  validateComplianceReceipt,
  type ComplianceReceipt,
} from "../../src/helpers/receipt";
import { startStaticServer } from "../../src/helpers/static-server";

const SAMPLE_SENDER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const SAMPLE_RECIPIENT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_VAULT = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

function makeSampleNote(overrides: Partial<NoteLinkPayload> = {}): NoteLinkPayload {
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
    memo: "ZK Settlement Test",
    ...overrides,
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

async function connectQuickUsdcWallet(page: Page): Promise<string> {
  await dismissPreloaderIfVisible(page);
  const faucetBtn = page.getByRole("button", { name: "Quick Testnet wallet + 10 USDC" });
  await expect(faucetBtn).toBeVisible({ timeout: 15_000 });
  await faucetBtn.click();
  const addrEl = page.getByTestId("wallet-address");
  await expect(addrEl).toBeVisible({ timeout: 60_000 });
  return ((await addrEl.textContent()) ?? "").trim();
}

test.describe("F05: Browser ZK Proof & Private USDC Settlement", { tag: ["@tier1", "@f05"] }, () => {
  test("[T1-F05] parses #v=1&... claim link on /claim and displays note summary", async ({
    page,
  }) => {
    const sample = makeSampleNote({ amountStroops: "15000000", localAmount: "15.00" });
    if (isDryRun()) {
      const link = buildNoteLink("https://veilcash.pro", sample);
      const parsed = parseNoteLink(link);
      expect(parsed.secret).toBe(sample.secret);
      expect(parsed.commitment).toBe(sample.commitment);
      expect(parsed.amountStroops).toBe("15000000");
      expect(parsed.memo).toBe("ZK Settlement Test");
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    const link = buildNoteLink(webUrl, sample);
    await gotoRoute(page, webUrl, `/claim${new URL(link).hash}`);

    const loc = await page.evaluate(() => ({
      hash: location.hash,
      search: location.search,
    }));
    expect(loc.search).toBe("");
    expect(loc.hash).toContain("v=1");

    await expect(page.getByText(/1\.50?\s*usdc|15\.00/i).first()).toBeVisible();
    await expect(page.getByText("ZK Settlement Test").first()).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F05] serves circuit proving artifacts (.wasm, .zkey, verification_key.json) cleanly", async ({
    page,
  }) => {
    if (isDryRun()) {
      const cfg = getConfig();
      const buildDir = path.join(cfg.rootDir, "circuits", "build");
      const wasmPath = path.join(buildDir, "veilcash_note_js", "veilcash_note.wasm");
      const zkeyPath = path.join(buildDir, "veilcash_note_final.zkey");
      const vkPath = path.join(buildDir, "verification_key.json");

      expect(fs.existsSync(wasmPath), `Missing ${wasmPath}`).toBe(true);
      expect(fs.existsSync(zkeyPath), `Missing ${zkeyPath}`).toBe(true);
      expect(fs.existsSync(vkPath), `Missing ${vkPath}`).toBe(true);

      const vk = JSON.parse(fs.readFileSync(vkPath, "utf8")) as {
        protocol?: string;
        curve?: string;
        nPublic?: number;
      };
      expect(vk.protocol).toBe("groth16");
      expect(vk.curve).toBe("bn128");
      expect(vk.nPublic).toBe(7);

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.mkdirSync(path.join(tmpDir, "circuits"), { recursive: true });
        fs.writeFileSync(path.join(tmpDir, "circuits", "a.wasm"), Buffer.from([0x00, 0x61, 0x73, 0x6d]));
        fs.writeFileSync(path.join(tmpDir, "circuits", "a.zkey"), Buffer.from([0x01, 0x02]));
        fs.writeFileSync(path.join(tmpDir, "circuits", "vk.json"), JSON.stringify(vk), "utf8");
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;

        const wasmRes = await fetch(`${srv.url}/circuits/a.wasm`);
        expect(wasmRes.status).toBe(200);
        expect(wasmRes.headers.get("content-type")).toBe("application/wasm");

        const zkeyRes = await fetch(`${srv.url}/circuits/a.zkey`);
        expect(zkeyRes.status).toBe(200);
        expect(zkeyRes.headers.get("content-type")).toBe("application/octet-stream");

        const vkRes = await fetch(`${srv.url}/circuits/vk.json`);
        expect(vkRes.status).toBe(200);
        expect(vkRes.headers.get("content-type")).toBe("application/json; charset=utf-8");
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const wasmRes = await page.request.get(`${webUrl}/circuits/veilcash_note.wasm`);
    expect(wasmRes.status(), "web/out/circuits/veilcash_note.wasm must exist").toBe(200);
    expect(wasmRes.headers()["content-type"]).toContain("application/wasm");
    expect((await wasmRes.body()).byteLength).toBeGreaterThan(1000);

    const zkeyRes = await page.request.get(`${webUrl}/circuits/veilcash_note_final.zkey`);
    expect(zkeyRes.status(), "web/out/circuits/veilcash_note_final.zkey must exist").toBe(200);
    expect((await zkeyRes.body()).byteLength).toBeGreaterThan(1000);

    const vkRes = await page.request.get(`${webUrl}/circuits/verification_key.json`);
    expect(vkRes.status(), "web/out/circuits/verification_key.json must exist").toBe(200);
    const vk = (await vkRes.json()) as { protocol?: string; curve?: string; nPublic?: number };
    expect(vk.protocol).toBe("groth16");
    expect(vk.curve).toBe("bn128");
    expect(vk.nPublic).toBe(7);
  });

  test("[T1-F05] generates browser Groth16 ZK proof and Poseidon nullifier without server leaks", async ({
    page,
  }) => {
    if (isDryRun()) {
      const cfg = getConfig();
      const vectorPath = path.join(cfg.rootDir, "circuits", "build", "sample_proof_vector.json");
      expect(fs.existsSync(vectorPath), `Missing ${vectorPath}`).toBe(true);
      const vector = JSON.parse(fs.readFileSync(vectorPath, "utf8")) as {
        publicSignals?: string[];
      };
      expect(Array.isArray(vector.publicSignals)).toBe(true);
      expect(vector.publicSignals?.length).toBe(7);
      for (const sig of vector.publicSignals ?? []) {
        const val = BigInt(sig);
        expect(val).toBeGreaterThanOrEqual(0n);
        expect(val).toBeLessThan(BN254_FR_MODULUS);
      }
      return;
    }

    test.setTimeout(180_000);
    const { webUrl, cfg } = requireLiveContext();
    expect(hasDeployedContracts(cfg), "Live ZK claim requires deployed vaultContractId").toBe(true);

    const sentinels = attachErrorSentinels(page);
    const cleanupAuth = await enableVirtualAuthenticator(page);
    const sample = makeSampleNote();
    const leakedUrls: string[] = [];

    page.on("request", (req) => {
      if (req.url().includes(sample.secret)) {
        leakedUrls.push(req.url());
      }
    });

    try {
      // Create a funded voucher first on /create to obtain a real deposited #note link
      await gotoRoute(page, webUrl, "/create");
      await connectQuickUsdcWallet(page);

      const amountInput = page.getByTestId("amount-input");
      await amountInput.fill("1");
      const submitCreate = page.getByTestId("create-note-submit");
      await submitCreate.click();

      const linkOutput = page.getByTestId("claim-link-output");
      await expect(linkOutput).toBeVisible({ timeout: 90_000 });
      const rawLink = await linkOutput.inputValue();

      const createdUrl = new URL(rawLink, webUrl);
      const parsed = parseNoteLink(createdUrl.toString());

      page.on("request", (req) => {
        if (req.url().includes(parsed.secret) || (req.postData() ?? "").includes(parsed.secret)) {
          leakedUrls.push(req.url());
        }
      });

      await gotoRoute(page, webUrl, `/claim${createdUrl.hash}`);
      await dismissPreloaderIfVisible(page);
      const loginBtn = page.getByTestId("cavos-login-btn");
      await expect(loginBtn).toBeVisible({ timeout: 15_000 });
      await loginBtn.click();
      await expect(page.getByTestId("wallet-address")).toBeVisible({ timeout: 60_000 });

      const claimBtn = page.getByTestId("claim-submit-btn");
      await expect(claimBtn).toBeEnabled({ timeout: 60_000 });
      await claimBtn.click();

      await expect(page.getByTestId("compliance-receipt-card")).toBeVisible({ timeout: 120_000 });
      expect(leakedUrls).toEqual([]);

      sentinels.assertNoErrors();
    } finally {
      await cleanupAuth();
    }
  });

  test("[T1-F05] settles USDC on-chain to receiver without exposing sender on claim UI", async ({
    page,
  }) => {
    if (isDryRun()) {
      const receipt: ComplianceReceipt = {
        version: 1,
        noteCommitment: randomBn254Hex(),
        nullifierHash: randomBn254Hex(),
        viewingTag: randomBn254Hex(),
        merkleRoot: randomBn254Hex(),
        amountUsdc: "10.00",
        localCurrency: "USD",
        localAmount: "10.00",
        mode: "voucher",
        recipient: SAMPLE_RECIPIENT,
        depositTxHash: "aa".repeat(32),
        claimTxHash: "bb".repeat(32),
        escrowId: null,
        network: "testnet",
        contractId: SAMPLE_VAULT,
        issuedAt: "2026-12-20T12:00:00.000Z",
        proofVerified: true,
      };
      expect(validateComplianceReceipt(receipt).valid).toBe(true);
      expect(() => assertNoSenderLeak(receipt, SAMPLE_SENDER)).not.toThrow();
      return;
    }

    test.setTimeout(180_000);
    const { webUrl, cfg } = requireLiveContext();
    expect(hasDeployedContracts(cfg), "Live settlement requires deployed vaultContractId").toBe(
      true,
    );

    const sentinels = attachErrorSentinels(page);
    const cleanupAuth = await enableVirtualAuthenticator(page);
    try {
      await gotoRoute(page, webUrl, "/create");
      const senderAddrText = await connectQuickUsdcWallet(page);

      const amountInput = page.getByTestId("amount-input");
      await amountInput.fill("1");

      const submitCreate = page.getByTestId("create-note-submit");
      await submitCreate.click();

      const linkOutput = page.getByTestId("claim-link-output");
      await expect(linkOutput).toBeVisible({ timeout: 90_000 });
      const rawLink = await linkOutput.inputValue();

      await gotoRoute(page, webUrl, `/claim${new URL(rawLink, webUrl).hash}`);
      await dismissPreloaderIfVisible(page);
      const loginBtn = page.getByTestId("cavos-login-btn");
      await expect(loginBtn).toBeVisible({ timeout: 15_000 });
      await loginBtn.click();
      await expect(page.getByTestId("wallet-address")).toBeVisible({ timeout: 60_000 });

      const claimBtn = page.getByTestId("claim-submit-btn");
      await expect(claimBtn).toBeEnabled({ timeout: 60_000 });
      await claimBtn.click();

      await expect(page.getByTestId("compliance-receipt-card")).toBeVisible({ timeout: 120_000 });

      if (senderAddrText) {
        const senderMatch = /\b[GC][A-Z2-7]{55}\b/.exec(senderAddrText);
        if (senderMatch) {
          const claimBody = await page.locator("main").innerText();
          expect(claimBody).not.toContain(senderMatch[0]);
        }
      }

      sentinels.assertNoErrors();
    } finally {
      await cleanupAuth();
    }
  });

  test("[T1-F05] rejects double-claim of the same voucher nullifier on second attempt", async ({
    page,
    context,
  }) => {
    if (isDryRun()) {
      const nullifierHex = randomBn254Hex();
      expect(isValidBn254Hex(nullifierHex)).toBe(true);

      const receipt: ComplianceReceipt = {
        version: 1,
        noteCommitment: randomBn254Hex(),
        nullifierHash: nullifierHex,
        viewingTag: randomBn254Hex(),
        merkleRoot: randomBn254Hex(),
        amountUsdc: "10.00",
        localCurrency: "USD",
        localAmount: "10.00",
        mode: "voucher",
        recipient: SAMPLE_RECIPIENT,
        depositTxHash: "aa".repeat(32),
        claimTxHash: "aa".repeat(32),
        escrowId: null,
        network: "testnet",
        contractId: SAMPLE_VAULT,
        issuedAt: "2026-12-20T12:00:00.000Z",
        proofVerified: true,
      };
      // Distinct tx check guards against replaying deposit as claim
      expect(validateComplianceReceipt(receipt).valid).toBe(false);
      return;
    }

    test.setTimeout(180_000);
    const { webUrl, cfg } = requireLiveContext();
    expect(hasDeployedContracts(cfg), "Live double-claim check requires deployed vaultContractId").toBe(
      true,
    );

    const sentinels = attachErrorSentinels(page);
    const cleanupAuth = await enableVirtualAuthenticator(page);
    try {
      await gotoRoute(page, webUrl, "/create");
      await connectQuickUsdcWallet(page);

      const amountInput = page.getByTestId("amount-input");
      await amountInput.fill("1");
      await page.getByTestId("create-note-submit").click();

      const linkOutput = page.getByTestId("claim-link-output");
      await expect(linkOutput).toBeVisible({ timeout: 90_000 });
      const rawLink = await linkOutput.inputValue();
      const noteHash = new URL(rawLink, webUrl).hash;

      await gotoRoute(page, webUrl, `/claim${noteHash}`);
      await dismissPreloaderIfVisible(page);
      const loginBtn = page.getByTestId("cavos-login-btn");
      await expect(loginBtn).toBeVisible({ timeout: 15_000 });
      await loginBtn.click();
      await expect(page.getByTestId("wallet-address")).toBeVisible({ timeout: 60_000 });

      const claimBtn = page.getByTestId("claim-submit-btn");
      await expect(claimBtn).toBeEnabled({ timeout: 60_000 });
      await claimBtn.click();
      await expect(page.getByTestId("compliance-receipt-card")).toBeVisible({ timeout: 120_000 });

      // Attempt second claim on a fresh page
      const secondPage = await context.newPage();
      const secondSentinels = attachErrorSentinels(secondPage);
      const cleanup2 = await enableVirtualAuthenticator(secondPage);
      try {
        await gotoRoute(secondPage, webUrl, `/claim${noteHash}`);
        await dismissPreloaderIfVisible(secondPage);
        await expect(secondPage.getByText("Already claimed")).toBeVisible({ timeout: 45_000 });
        await expect(secondPage.getByTestId("claim-submit-btn")).toBeDisabled();
        secondSentinels.assertNoErrors();
      } finally {
        await cleanup2();
        await secondPage.close();
      }

      sentinels.assertNoErrors();
    } finally {
      await cleanupAuth();
    }
  });
});
