import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import {
  getConfig,
  hasDeployedContracts,
  isDryRun,
  type VeilCashE2EConfig,
} from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import {
  BN254_FR_MODULUS,
  buildNoteLink,
  isValidBn254Hex,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import { checkContractExists } from "../../src/helpers/stellar-testnet";

const TESTNET_USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

function usdcToStroops(decimalAmount: string): string {
  const trimmed = decimalAmount.trim();
  const [wholePart, fracPart = ""] = trimmed.split(".");
  if (!/^\d+$/.test(wholePart) || !/^\d{0,7}$/.test(fracPart)) {
    throw new Error(`Invalid 7-decimal USDC amount: ${decimalAmount}`);
  }
  const paddedFrac = fracPart.padEnd(7, "0");
  const stroops = BigInt(wholePart) * 10_000_000n + BigInt(paddedFrac);
  if (stroops <= 0n) {
    throw new Error(`Amount must be positive: ${decimalAmount}`);
  }
  return stroops.toString();
}

function makeVoucherPayload(overrides: Partial<NoteLinkPayload> = {}): NoteLinkPayload {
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
    memo: "Private coffee voucher",
    ...overrides,
  };
}

function requireLiveContext(): { webUrl: string; cfg: VeilCashE2EConfig } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

async function selectVoucherMode(page: Page): Promise<void> {
  const voucherToggle = page
    .getByRole("button", { name: /1-on-1|voucher|single/i })
    .or(page.getByRole("radio", { name: /1-on-1|voucher|single/i }))
    .or(page.getByTestId("mode-voucher"))
    .first();
  await expect(voucherToggle).toBeVisible();
  await voucherToggle.click();
}

test.describe("F01: 1-on-1 Private Cash Note Creation", { tag: ["@tier1", "@f01"] }, () => {
  test("[T1-F01] renders 1-on-1 private voucher creation controls on /create", async ({ page }) => {
    if (isDryRun()) {
      const payload = makeVoucherPayload();
      const validation = validateNoteLink(payload);
      expect(validation.valid).toBe(true);
      expect(validation.errors).toEqual([]);

      const link = buildNoteLink("https://veilcash.xyz", payload);
      const parsed = parseNoteLink(link);
      expect(parsed.mode).toBe("voucher");
      expect(parsed.totalClaims).toBe(1);
      expect(new URL(link).hash).toContain("m=voucher");
      expect(new URL(link).hash).toContain("n=1");
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    await expect(
      page.getByRole("heading", { name: /create|cash note|voucher|send/i }).first(),
    ).toBeVisible();

    await selectVoucherMode(page);

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await expect(amountInput).toBeVisible();

    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();
    await expect(submitBtn).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F01] converts USDC decimal amounts to 7-decimal Stellar stroops for voucher notes", async ({
    page,
  }) => {
    if (isDryRun()) {
      const cases: Array<[string, string]> = [
        ["1.00", "10000000"],
        ["0.50", "5000000"],
        ["25.1234567", "251234567"],
        ["0.0000001", "1"],
      ];
      for (const [usdc, expectedStroops] of cases) {
        const stroops = usdcToStroops(usdc);
        expect(stroops).toBe(expectedStroops);
        const res = validateNoteLink(
          makeVoucherPayload({
            amountStroops: stroops,
            localAmount: usdc,
          }),
        );
        expect(res.valid).toBe(true);
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await selectVoucherMode(page);

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("12.50");

    await expect(page.getByText(/12\.50?\s*usdc/i).first()).toBeVisible();

    const slotsInput = page
      .getByLabel(/claims|slots|recipients/i)
      .or(page.getByTestId("total-claims-input"))
      .first();
    const visibleCount = await slotsInput.count();
    if (visibleCount > 0 && (await slotsInput.isVisible())) {
      const val = await slotsInput.inputValue();
      expect(val).toBe("1");
    }

    sentinels.assertNoErrors();
  });

  test("[T1-F01] generates #v=1&... or #note= claim URL keeping secret in fragment only", async ({
    page,
  }) => {
    if (isDryRun()) {
      const payload = makeVoucherPayload({
        amountStroops: "50000000",
        localAmount: "5.00",
        memo: "Coffee voucher",
      });
      const url = buildNoteLink("https://veilcash.xyz", payload);
      const parsedUrl = new URL(url);
      expect(parsedUrl.search).toBe("");
      expect(parsedUrl.pathname).toBe("/claim");
      expect(parsedUrl.hash.startsWith("#v=1&")).toBe(true);

      const roundtrip = parseNoteLink(url);
      expect(roundtrip).toEqual(payload);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await selectVoucherMode(page);

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("5");

    const memoInput = page
      .getByLabel(/memo|note|message/i)
      .or(page.getByPlaceholder(/memo|message|note/i))
      .or(page.getByTestId("memo-input"))
      .first();
    if ((await memoInput.count()) > 0 && (await memoInput.isVisible())) {
      await memoInput.fill("Coffee voucher");
    }

    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();
    await submitBtn.click();

    const linkOutput = page
      .getByTestId("claim-link-output")
      .or(page.locator('input[value*="#"], a[href*="#"], code:has-text("#")'))
      .first();
    await expect(linkOutput).toBeVisible({ timeout: 60_000 });

    const tagName = await linkOutput.evaluate((el) => el.tagName.toLowerCase());
    const rawLink =
      tagName === "input"
        ? await linkOutput.inputValue()
        : tagName === "a"
          ? ((await linkOutput.getAttribute("href")) ?? "")
          : ((await linkOutput.textContent()) ?? "").trim();

    const resolvedUrl = new URL(rawLink, webUrl).toString();
    expect(new URL(resolvedUrl).search).toBe("");
    const parsed = parseNoteLink(resolvedUrl);
    expect(parsed.mode).toBe("voucher");
    expect(parsed.totalClaims).toBe(1);

    sentinels.assertNoErrors();
  });

  test("[T1-F01] produces distinct secret and BN254-bounded commitment hex for consecutive vouchers", async ({
    page,
  }) => {
    if (isDryRun()) {
      const p1 = makeVoucherPayload({ leafIndex: 0 });
      const p2 = makeVoucherPayload({ leafIndex: 1 });

      expect(isValidBn254Hex(p1.secret)).toBe(true);
      expect(isValidBn254Hex(p1.commitment)).toBe(true);
      expect(isValidBn254Hex(p2.secret)).toBe(true);
      expect(isValidBn254Hex(p2.commitment)).toBe(true);
      expect(BigInt(`0x${p1.secret}`)).toBeGreaterThan(0n);
      expect(BigInt(`0x${p1.secret}`)).toBeLessThan(BN254_FR_MODULUS);
      expect(p1.secret).not.toBe(p2.secret);
      expect(p1.commitment).not.toBe(p2.commitment);

      const u1 = buildNoteLink("https://veilcash.xyz", p1);
      const u2 = buildNoteLink("https://veilcash.xyz", p2);
      expect(u1).not.toBe(u2);
      expect(parseNoteLink(u1).secret).toBe(p1.secret);
      expect(parseNoteLink(u2).secret).toBe(p2.secret);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);

    const createOneVoucher = async (amount: string): Promise<NoteLinkPayload> => {
      await gotoRoute(page, webUrl, "/create");
      await selectVoucherMode(page);
      const amountInput = page
        .getByLabel(/amount|usdc/i)
        .or(page.getByPlaceholder(/amount|usdc|10/i))
        .or(page.getByTestId("amount-input"))
        .first();
      await amountInput.fill(amount);

      const submitBtn = page
        .getByRole("button", { name: /create|mint|deposit|generate/i })
        .or(page.getByTestId("create-note-submit"))
        .first();
      await submitBtn.click();

      const linkOutput = page
        .getByTestId("claim-link-output")
        .or(page.locator('input[value*="#"], a[href*="#"], code:has-text("#")'))
        .first();
      await expect(linkOutput).toBeVisible({ timeout: 60_000 });
      const tagName = await linkOutput.evaluate((el) => el.tagName.toLowerCase());
      const rawLink =
        tagName === "input"
          ? await linkOutput.inputValue()
          : tagName === "a"
            ? ((await linkOutput.getAttribute("href")) ?? "")
            : ((await linkOutput.textContent()) ?? "").trim();
      return parseNoteLink(new URL(rawLink, webUrl).toString());
    };

    const first = await createOneVoucher("2");
    const second = await createOneVoucher("3");

    expect(first.secret).not.toBe(second.secret);
    expect(first.commitment).not.toBe(second.commitment);
    expect(isValidBn254Hex(first.secret)).toBe(true);
    expect(isValidBn254Hex(second.secret)).toBe(true);

    sentinels.assertNoErrors();
  });

  test("[T1-F01] executes real voucher deposit to veilcash_vault when Testnet vault is deployed", async ({
    page,
  }) => {
    if (isDryRun()) {
      const cfg = getConfig({} as NodeJS.ProcessEnv);
      expect(cfg.usdcSacId).toBe(TESTNET_USDC_SAC);
      expect(typeof hasDeployedContracts(cfg)).toBe("boolean");

      const payload = makeVoucherPayload({ leafIndex: 7, amountStroops: "10000000" });
      const link = buildNoteLink("https://veilcash.xyz", payload);
      expect(parseNoteLink(link).leafIndex).toBe(7);
      return;
    }

    const { webUrl, cfg } = requireLiveContext();
    expect(hasDeployedContracts(cfg), "Live F01 deposit requires deployed vaultContractId").toBe(
      true,
    );
    const contractCheck = await checkContractExists(cfg.vaultContractId!, cfg.rpcUrl);
    expect(contractCheck.exists).toBe(true);

    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await selectVoucherMode(page);

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("1");

    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();
    await submitBtn.click();

    const linkOutput = page
      .getByTestId("claim-link-output")
      .or(page.locator('input[value*="#"], a[href*="#"], code:has-text("#")'))
      .first();
    await expect(linkOutput).toBeVisible({ timeout: 90_000 });

    const txIndicator = page
      .locator('a[href*="stellar.expert"], [data-testid="deposit-tx-hash"]')
      .or(page.getByText(/[0-9a-f]{64}/i))
      .first();
    await expect(txIndicator).toBeVisible({ timeout: 90_000 });

    sentinels.assertNoErrors();
  });
});
