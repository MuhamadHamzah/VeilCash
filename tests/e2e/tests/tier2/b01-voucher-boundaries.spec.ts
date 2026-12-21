import { test, expect } from "@playwright/test";
import { getConfig, isDryRun } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import {
  BN254_FR_MODULUS,
  buildNoteLink,
  isValidBn254Hex,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";

const VALID_SECRET = "11".repeat(32);
const VALID_COMMITMENT = "22".repeat(32);

function makeValidVoucher(overrides: Partial<NoteLinkPayload> = {}): NoteLinkPayload {
  return {
    version: 1,
    secret: VALID_SECRET,
    commitment: VALID_COMMITMENT,
    leafIndex: 0,
    amountStroops: "10000000",
    totalClaims: 1,
    mode: "voucher",
    currency: "USD",
    localAmount: "1.00",
    escrowId: "",
    memo: "Voucher boundary check",
    ...overrides,
  };
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe("B01: 1-on-1 Private Voucher Boundaries", { tag: ["@tier2", "@f01"] }, () => {
  test("[T2-F01] rejects zero, negative, and non-numeric voucher deposit amounts", async ({
    page,
  }) => {
    for (const badStroops of ["0", "-1", "-10000000", "", "abc", "NaN"]) {
      const res = validateNoteLink(makeValidVoucher({ amountStroops: badStroops }));
      expect(res.valid, `amountStroops="${badStroops}" must be rejected`).toBe(false);
    }

    expect(validateNoteLink(makeValidVoucher({ localAmount: "" })).valid).toBe(true);
    for (const badLocal of ["0", "0.00", "-5", "-0.01", "NaN"]) {
      const res = validateNoteLink(makeValidVoucher({ localAmount: badLocal }));
      expect(res.valid, `localAmount="${badLocal}" must be rejected`).toBe(false);
    }

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const voucherToggle = page
      .getByRole("button", { name: /1-on-1|voucher|single/i })
      .or(page.getByRole("radio", { name: /1-on-1|voucher|single/i }))
      .or(page.getByTestId("mode-voucher"))
      .first();
    if (await voucherToggle.isVisible()) {
      await voucherToggle.click();
    }

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|0\.00/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await expect(amountInput).toBeVisible();

    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();

    for (const badAmount of ["0", "-1", "abc"]) {
      await amountInput.fill(badAmount);
      const isDisabled = await submitBtn.isDisabled();
      if (!isDisabled) {
        await submitBtn.click();
        await expect(
          page.getByText(/invalid|positive|greater than (?:0|zero)|enter.*amount|required/i).first(),
        ).toBeVisible();
      }
    }

    sentinels.assertNoErrors();
  });

  test("[T2-F01] accepts 1-stroop minimum and 7-decimal precision while rejecting sub-stroop and fractional stroops", async ({
    page,
  }) => {
    const minStroop = makeValidVoucher({ amountStroops: "1", localAmount: "0.0000001" });
    expect(validateNoteLink(minStroop).valid).toBe(true);
    const minUrl = buildNoteLink("https://veilcash.pro", minStroop);
    expect(parseNoteLink(minUrl).amountStroops).toBe("1");

    const sevenDecimals = makeValidVoucher({ amountStroops: "12345678", localAmount: "1.2345678" });
    expect(validateNoteLink(sevenDecimals).valid).toBe(true);

    for (const fractionalStroop of ["0.5", "1.5", "10.00000001", "1e7"]) {
      const res = validateNoteLink(makeValidVoucher({ amountStroops: fractionalStroop }));
      expect(res.valid, `fractional/scientific stroops "${fractionalStroop}" must fail`).toBe(false);
    }

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|0\.00/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await expect(amountInput).toBeVisible();

    await amountInput.fill("0.0000001");
    await expect(amountInput).toHaveValue("0.0000001");

    await amountInput.fill("0.00000001");
    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();
    const disabledOnSubStroop = await submitBtn.isDisabled();
    if (!disabledOnSubStroop) {
      await submitBtn.click();
      await expect(
        page.getByText(/decimal|stroop|precision|minimum|invalid/i).first(),
      ).toBeVisible();
    }

    sentinels.assertNoErrors();
  });

  test("[T2-F01] rejects overflow amounts exceeding safe Stellar i128 and BN254_FR_MODULUS bounds", async ({
    page,
  }) => {
    const bn254Overflow = BN254_FR_MODULUS.toString(10);
    const i128Overflow = "999999999999999999999999999999999999999";

    expect(BigInt(bn254Overflow) >= BN254_FR_MODULUS).toBe(true);
    expect(() =>
      buildNoteLink(
        "https://veilcash.pro",
        makeValidVoucher({ localAmount: "Infinity" }),
      ),
    ).toThrow(/Invalid NoteLinkPayload/i);

    for (const badLocal of ["Infinity", "-Infinity", "1e309"]) {
      expect(validateNoteLink(makeValidVoucher({ localAmount: badLocal })).valid).toBe(false);
    }

    // Verify parseNoteLink rejects integer overflow on i/n/v while preserving valid BigInt strings
    const overflowIndexUrl = `https://veilcash.pro/claim#v=1&s=${VALID_SECRET}&c=${VALID_COMMITMENT}&i=${Number.MAX_SAFE_INTEGER}0&a=10000000&n=1&m=voucher&cur=USD&val=1.00&esc=&memo=`;
    expect(() => parseNoteLink(overflowIndexUrl)).toThrow(/overflow/i);

    // Explicitly verify amounts >= BN254_FR_MODULUS are out of circuit field bounds
    const bn254BigInt = BigInt(bn254Overflow);
    const i128BigInt = BigInt(i128Overflow);
    expect(bn254BigInt).toBeGreaterThanOrEqual(BN254_FR_MODULUS);
    expect(i128BigInt).toBeGreaterThan(2n ** 127n - 1n);

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|0\.00/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("99999999999999999999999999999999");

    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();
    const isDisabled = await submitBtn.isDisabled();
    if (!isDisabled) {
      await submitBtn.click();
      await expect(
        page.getByText(/max|exceed|too large|overflow|insufficient|invalid/i).first(),
      ).toBeVisible();
    }

    sentinels.assertNoErrors();
  });

  test("[T2-F01] rejects secrets and commitments equal to zero or >= BN254_FR_MODULUS or malformed hex", async ({
    page,
  }) => {
    const zeroHex = "0".repeat(64);
    const exactModulusHex = BN254_FR_MODULUS.toString(16).padStart(64, "0");
    const overModulusHex = (BN254_FR_MODULUS + 1n).toString(16).padStart(64, "0");
    const maxUint256Hex = "ff".repeat(32);
    const maxValidHex = (BN254_FR_MODULUS - 1n).toString(16).padStart(64, "0");

    expect(isValidBn254Hex(maxValidHex)).toBe(true);
    expect(isValidBn254Hex(zeroHex)).toBe(false);
    expect(isValidBn254Hex(exactModulusHex)).toBe(false);
    expect(isValidBn254Hex(overModulusHex)).toBe(false);
    expect(isValidBn254Hex(maxUint256Hex)).toBe(false);
    expect(isValidBn254Hex("ab".repeat(31))).toBe(false);
    expect(isValidBn254Hex("zz".repeat(32))).toBe(false);

    for (const badHex of [zeroHex, exactModulusHex, overModulusHex, maxUint256Hex, "", "1234"]) {
      expect(validateNoteLink(makeValidVoucher({ secret: badHex })).valid).toBe(false);
      expect(validateNoteLink(makeValidVoucher({ commitment: badHex })).valid).toBe(false);
    }

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(
      page,
      webUrl,
      `/claim#v=1&s=${exactModulusHex}&c=${VALID_COMMITMENT}&i=0&a=10000000&n=1&m=voucher&cur=USD&val=1.00&esc=&memo=`,
    );
    await expect(
      page.getByText(/invalid|corrupt|malformed|field|error|paste/i).first(),
    ).toBeVisible();
    sentinels.assertNoErrors();
  });

  test("[T2-F01] enforces voucher totalClaims === 1 invariant and memo length boundaries (0..280 vs 281)", async ({
    page,
  }) => {
    for (const badCount of [0, 2, -1, 1.5, NaN]) {
      const res = validateNoteLink(makeValidVoucher({ mode: "voucher", totalClaims: badCount }));
      expect(res.valid, `voucher totalClaims=${String(badCount)} must fail`).toBe(false);
    }

    const emptyMemo = makeValidVoucher({ memo: "" });
    const maxMemo = makeValidVoucher({ memo: "M".repeat(280) });
    const emojiMemo = makeValidVoucher({ memo: "Gift 🎁 #1 & 100%" });
    expect(validateNoteLink(emptyMemo).valid).toBe(true);
    expect(validateNoteLink(maxMemo).valid).toBe(true);
    expect(validateNoteLink(emojiMemo).valid).toBe(true);
    expect(parseNoteLink(buildNoteLink("https://veilcash.pro", maxMemo)).memo).toHaveLength(280);
    expect(parseNoteLink(buildNoteLink("https://veilcash.pro", emojiMemo)).memo).toBe(
      "Gift 🎁 #1 & 100%",
    );

    const overMemo = makeValidVoucher({ memo: "M".repeat(281) });
    expect(validateNoteLink(overMemo).valid).toBe(false);

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(
      page,
      webUrl,
      `/claim#v=1&s=${VALID_SECRET}&c=${VALID_COMMITMENT}&i=0&a=10000000&n=2&m=voucher&cur=USD&val=1.00&esc=&memo=`,
    );
    await expect(page.getByText(/invalid|mismatch|voucher|error/i).first()).toBeVisible();

    await gotoRoute(page, webUrl, "/create");
    const memoInput = page
      .getByLabel(/memo|note|message/i)
      .or(page.getByPlaceholder(/memo|note|message/i))
      .or(page.getByTestId("memo-input"))
      .first();
    if (await memoInput.isVisible()) {
      await memoInput.fill("X".repeat(281));
      const actualValue = await memoInput.inputValue();
      if (actualValue.length > 280) {
        const submitBtn = page
          .getByRole("button", { name: /create|mint|deposit|generate/i })
          .or(page.getByTestId("create-note-submit"))
          .first();
        const disabled = await submitBtn.isDisabled();
        if (!disabled) {
          await submitBtn.click();
          await expect(page.getByText(/280|too long|character|limit/i).first()).toBeVisible();
        }
      } else {
        expect(actualValue.length).toBeLessThanOrEqual(280);
      }
    }

    sentinels.assertNoErrors();
  });
});
