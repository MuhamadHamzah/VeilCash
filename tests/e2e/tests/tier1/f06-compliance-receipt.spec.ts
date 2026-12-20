import { test, expect } from "@playwright/test";
import crypto from "node:crypto";
import { getConfig, isDryRun, type VeilCashE2EConfig } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import { isValidBn254Hex } from "../../src/helpers/note-link";
import {
  assertNoSenderLeak,
  validateComplianceReceipt,
  type ComplianceReceipt,
} from "../../src/helpers/receipt";

const SAMPLE_SENDER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const SAMPLE_RECIPIENT_G = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_RECIPIENT_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SAMPLE_VAULT_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SAMPLE_ESCROW_C = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

function makeReceipt(overrides: Partial<ComplianceReceipt> = {}): ComplianceReceipt {
  return {
    version: 1,
    noteCommitment: randomBn254Hex(),
    nullifierHash: randomBn254Hex(),
    viewingTag: randomBn254Hex(),
    merkleRoot: randomBn254Hex(),
    amountUsdc: "25.00",
    localCurrency: "EUR",
    localAmount: "23.15",
    mode: "voucher",
    recipient: SAMPLE_RECIPIENT_G,
    depositTxHash: crypto.randomBytes(32).toString("hex"),
    claimTxHash: crypto.randomBytes(32).toString("hex"),
    escrowId: null,
    network: "testnet",
    contractId: SAMPLE_VAULT_C,
    issuedAt: "2026-12-20T12:00:00.000Z",
    proofVerified: true,
    ...overrides,
  };
}

function requireLiveContext(): { webUrl: string; cfg: VeilCashE2EConfig } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe("F06: Selective Disclosure Compliance Receipt & Verifier", { tag: ["@tier1", "@f06"] }, () => {
  test("[T1-F06] validates ComplianceReceipt completeness for 1-on-1 voucher (G... recipient)", async ({
    page,
  }) => {
    const receipt = makeReceipt({ mode: "voucher", recipient: SAMPLE_RECIPIENT_G, escrowId: null });
    expect(validateComplianceReceipt(receipt)).toEqual({ valid: true, errors: [] });

    if (isDryRun()) {
      expect(receipt.version).toBe(1);
      expect(receipt.network).toBe("testnet");
      expect(receipt.proofVerified).toBe(true);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/verify");
    await expect(page.getByRole("heading", { name: /verify|compliance|receipt/i }).first()).toBeVisible();
    sentinels.assertNoErrors();
  });

  test("[T1-F06] validates ComplianceReceipt completeness for multi-claim drop (C... Passkey + escrowId)", async ({
    page,
  }) => {
    const receipt = makeReceipt({
      mode: "drop",
      recipient: SAMPLE_RECIPIENT_C,
      escrowId: SAMPLE_ESCROW_C,
      localCurrency: "IDR",
      localAmount: "395000",
    });
    expect(validateComplianceReceipt(receipt)).toEqual({ valid: true, errors: [] });

    if (isDryRun()) {
      expect(receipt.escrowId).toBe(SAMPLE_ESCROW_C);
      expect(receipt.mode).toBe("drop");
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/verify");

    const jsonInput = page
      .getByLabel(/receipt|json/i)
      .or(page.getByPlaceholder(/paste.*receipt|json/i))
      .or(page.locator("textarea"))
      .first();
    await expect(jsonInput).toBeVisible();
    await jsonInput.fill(JSON.stringify(receipt, null, 2));

    const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
    await verifyBtn.click();

    await expect(page.getByText(/verified|valid|authentic/i).first()).toBeVisible();
    sentinels.assertNoErrors();
  });

  test("[T1-F06] enforces valid BN254 viewingTag, distinct tx hashes, and zero sender leak", () => {
    const receipt = makeReceipt();
    expect(isValidBn254Hex(receipt.viewingTag)).toBe(true);
    expect(receipt.depositTxHash).not.toBe(receipt.claimTxHash);
    expect(() => assertNoSenderLeak(receipt, SAMPLE_SENDER)).not.toThrow();

    const leaked = { ...receipt, metadata: { SenderAddress: SAMPLE_SENDER } };
    expect(validateComplianceReceipt(leaked).valid).toBe(false);
    expect(() =>
      assertNoSenderLeak(leaked as unknown as ComplianceReceipt, SAMPLE_SENDER),
    ).toThrow(/Forbidden field/i);
  });

  test("[T1-F06] renders /verify receipt verifier UI and verifies valid ComplianceReceipt JSON", async ({
    page,
  }) => {
    const receipt = makeReceipt({
      localCurrency: "TRY",
      localAmount: "875.50",
    });

    if (isDryRun()) {
      const check = validateComplianceReceipt(receipt);
      expect(check.valid).toBe(true);
      const roundtripped = JSON.parse(JSON.stringify(receipt)) as ComplianceReceipt;
      expect(validateComplianceReceipt(roundtripped).valid).toBe(true);
      expect(() => assertNoSenderLeak(roundtripped, SAMPLE_SENDER)).not.toThrow();
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/verify");

    const jsonInput = page
      .getByLabel(/receipt|json/i)
      .or(page.getByPlaceholder(/paste.*receipt|json/i))
      .or(page.locator("textarea"))
      .first();
    await expect(jsonInput).toBeVisible();
    await jsonInput.fill(JSON.stringify(receipt, null, 2));

    const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
    await verifyBtn.click();

    await expect(page.getByText(/verified|valid|authentic/i).first()).toBeVisible();
    await expect(page.getByText(new RegExp(receipt.nullifierHash.slice(0, 12), "i")).first()).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F06] detects tampered receipt fields and supports printable audit certificate view", async ({
    page,
  }) => {
    const valid = makeReceipt();
    const tampered = { ...valid, proofVerified: false, amountUsdc: "0" };

    if (isDryRun()) {
      const res = validateComplianceReceipt(tampered);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("proofVerified"))).toBe(true);
      expect(res.errors.some((e) => e.includes("amountUsdc"))).toBe(true);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/verify");

    const jsonInput = page
      .getByLabel(/receipt|json/i)
      .or(page.getByPlaceholder(/paste.*receipt|json/i))
      .or(page.locator("textarea"))
      .first();
    await jsonInput.fill(JSON.stringify(tampered, null, 2));

    const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
    await verifyBtn.click();

    await expect(
      page.getByText(/invalid|tampered|failed|unverified|error/i).first(),
    ).toBeVisible();

    // Verify valid receipt renders cleanly in print media
    await jsonInput.fill(JSON.stringify(valid, null, 2));
    await verifyBtn.click();
    await expect(page.getByText(/verified|valid|authentic/i).first()).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("main").first()).toBeVisible();

    sentinels.assertNoErrors();
  });
});
