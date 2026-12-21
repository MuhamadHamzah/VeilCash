import { test, expect, type Page } from "@playwright/test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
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
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import {
  buildNoteLink,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import {
  validateComplianceReceipt,
  type ComplianceReceipt,
} from "../../src/helpers/receipt";
import { checkContractExists } from "../../src/helpers/stellar-testnet";

const SAMPLE_ESCROW_C = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const SAMPLE_VAULT_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

function makeEscrowNote(escrowId: string): NoteLinkPayload {
  return {
    version: 1,
    secret: randomBn254Hex(),
    commitment: randomBn254Hex(),
    leafIndex: 3,
    amountStroops: "50000000",
    totalClaims: 1,
    mode: "voucher",
    currency: "EUR",
    localAmount: "46.20",
    escrowId,
    memo: "Milestone 1 design delivery",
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

test.describe("F08: Trustless Work / Soroban Milestone Escrow", { tag: ["@tier1", "@f08"] }, () => {
  test("[T1-F08] renders Trustless Work / Soroban milestone escrow toggle on /create", async ({
    page,
  }) => {
    if (isDryRun()) {
      const noEscrow = makeEscrowNote("");
      const withContractEscrow = makeEscrowNote(SAMPLE_ESCROW_C);
      const withHexEscrow = makeEscrowNote("11".repeat(32));

      expect(validateNoteLink(noEscrow).valid).toBe(true);
      expect(validateNoteLink(withContractEscrow).valid).toBe(true);
      expect(validateNoteLink(withHexEscrow).valid).toBe(true);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const escrowToggle = page.getByTestId("escrow-toggle");
    await expect(escrowToggle).toBeVisible();
    await escrowToggle.click();

    await expect(page.getByTestId("escrow-milestone-title")).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F08] displays milestone escrow management workflow controls on /escrow", async ({
    page,
  }) => {
    if (isDryRun()) {
      const receiptWithEscrow: ComplianceReceipt = {
        version: 1,
        noteCommitment: randomBn254Hex(),
        nullifierHash: randomBn254Hex(),
        viewingTag: randomBn254Hex(),
        merkleRoot: randomBn254Hex(),
        amountUsdc: "50.00",
        localCurrency: "EUR",
        localAmount: "46.20",
        mode: "voucher",
        recipient: Keypair.random().publicKey(),
        depositTxHash: "aa".repeat(32),
        claimTxHash: "bb".repeat(32),
        escrowId: SAMPLE_ESCROW_C,
        network: "testnet",
        contractId: SAMPLE_VAULT_C,
        issuedAt: "2026-12-20T12:00:00.000Z",
        proofVerified: true,
      };
      expect(validateComplianceReceipt(receiptWithEscrow).valid).toBe(true);
      expect(validateComplianceReceipt({ ...receiptWithEscrow, escrowId: "bad-id" }).valid).toBe(
        false,
      );
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/escrow");

    await expect(
      page.getByRole("heading", { name: /escrow|milestone|trustless/i }).first(),
    ).toBeVisible();
    await expect(
      page
        .getByRole("button", { name: /initialize|create|fund|approve|release/i })
        .first(),
    ).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F08] initializes and funds a milestone escrow via veilcash_escrow on Testnet", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      try {
        fs.mkdirSync(path.join(tmpRoot, "scripts"), { recursive: true });
        fs.writeFileSync(
          path.join(tmpRoot, "scripts", "deployments.json"),
          JSON.stringify({
            contracts: {
              veilcash_vault: SAMPLE_VAULT_C,
              veilcash_escrow: SAMPLE_ESCROW_C,
            },
          }),
          "utf8",
        );
        const discovered = getConfig({ VEILCASH_ROOT_DIR: tmpRoot } as NodeJS.ProcessEnv);
        expect(discovered.escrowContractId).toBe(SAMPLE_ESCROW_C);
        expect(StrKey.isValidContract(discovered.escrowContractId!)).toBe(true);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
      return;
    }

    test.setTimeout(150_000);
    const { webUrl, cfg } = requireLiveContext();
    expect(hasDeployedContracts(cfg), "Live F08 requires deployed escrowContractId").toBe(true);
    const escrowExists = await checkContractExists(cfg.escrowContractId!, cfg.rpcUrl);
    expect(escrowExists.exists).toBe(true);

    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/escrow");
    await connectQuickUsdcWallet(page);

    const titleInput = page.getByTestId("escrow-milestone-title");
    await titleInput.fill("E2E Milestone #1");

    const amountInput = page.getByTestId("escrow-amount-input");
    await amountInput.fill("1");

    const initBtn = page.getByTestId("escrow-init-btn");
    await initBtn.click();
    await expect(page.getByText("Escrow state loaded from Stellar Testnet.")).toBeVisible({
      timeout: 60_000,
    });

    const fundBtn = page.getByRole("button", { name: "Fund USDC" });
    await fundBtn.click();
    await expect(page.getByText("Escrow fund confirmed on Stellar Testnet.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText("true / false / false")).toBeVisible({ timeout: 30_000 });

    sentinels.assertNoErrors();
  });

  test("[T1-F08] progresses milestone status through approval and fund release", async ({
    page,
  }) => {
    if (isDryRun()) {
      const escrowHex = "22".repeat(32);
      const note = makeEscrowNote(escrowHex);
      const link = buildNoteLink("https://veilcash.pro", note);
      expect(new URL(link).hash).toContain(`esc=${escrowHex}`);
      const parsed = parseNoteLink(link);
      expect(parsed.escrowId).toBe(escrowHex);
      return;
    }

    test.setTimeout(180_000);
    const { webUrl, cfg } = requireLiveContext();
    expect(hasDeployedContracts(cfg), "Live F08 lifecycle requires deployed escrowContractId").toBe(
      true,
    );

    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/escrow");
    await connectQuickUsdcWallet(page);

    await page.getByTestId("escrow-amount-input").fill("1");

    // 1. Initialize escrow
    await page.getByTestId("escrow-init-btn").click();
    await expect(page.getByText("Escrow state loaded from Stellar Testnet.")).toBeVisible({
      timeout: 60_000,
    });

    // 2. Fund USDC
    await page.getByRole("button", { name: "Fund USDC" }).click();
    await expect(page.getByText("Escrow fund confirmed on Stellar Testnet.")).toBeVisible({
      timeout: 60_000,
    });

    // 3. Mark delivered
    await page.getByRole("button", { name: "Mark delivered" }).click();
    await expect(page.getByText("Escrow status confirmed on Stellar Testnet.")).toBeVisible({
      timeout: 60_000,
    });

    // 4. Approve milestone
    await page.getByTestId("escrow-approve-btn").click();
    await expect(page.getByText("Escrow approve confirmed on Stellar Testnet.")).toBeVisible({
      timeout: 60_000,
    });

    // 5. Release funds
    await page.getByTestId("escrow-release-btn").click();
    await expect(page.getByText("Escrow release confirmed on Stellar Testnet.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText("true / true / true")).toBeVisible({ timeout: 30_000 });

    sentinels.assertNoErrors();
  });

  test("[T1-F08] links escrowId between escrow-locked Cash Note and ComplianceReceipt", async ({
    page,
  }) => {
    const escrowHex = "33".repeat(32);
    const note = makeEscrowNote(escrowHex);
    const receipt: ComplianceReceipt = {
      version: 1,
      noteCommitment: note.commitment,
      nullifierHash: randomBn254Hex(),
      viewingTag: randomBn254Hex(),
      merkleRoot: randomBn254Hex(),
      amountUsdc: "5.00",
      localCurrency: "EUR",
      localAmount: "4.62",
      mode: "voucher",
      recipient: Keypair.random().publicKey(),
      depositTxHash: "cc".repeat(32),
      claimTxHash: "dd".repeat(32),
      escrowId: escrowHex,
      network: "testnet",
      contractId: SAMPLE_VAULT_C,
      issuedAt: "2026-12-20T12:00:00.000Z",
      proofVerified: true,
    };

    if (isDryRun()) {
      const url = buildNoteLink("https://veilcash.pro", note);
      const parsed = parseNoteLink(url);
      expect(parsed.escrowId).toBe(escrowHex);
      expect(validateComplianceReceipt(receipt).valid).toBe(true);
      expect(receipt.escrowId).toBe(parsed.escrowId);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    const url = buildNoteLink(webUrl, note);
    await gotoRoute(page, webUrl, `/claim${new URL(url).hash}`);

    await expect(page.getByText(/escrow/i).first()).toBeVisible();
    await expect(page.getByText(new RegExp(escrowHex.slice(0, 10), "i")).first()).toBeVisible();

    sentinels.assertNoErrors();
  });
});
