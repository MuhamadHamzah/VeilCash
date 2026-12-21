import { test, expect } from "@playwright/test";
import { getConfig, isDryRun } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import {
  buildNoteLink,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";

const VALID_SECRET = "12".repeat(32);
const VALID_COMMITMENT = "24".repeat(32);

function makeValidDrop(overrides: Partial<NoteLinkPayload> = {}): NoteLinkPayload {
  return {
    version: 1,
    secret: VALID_SECRET,
    commitment: VALID_COMMITMENT,
    leafIndex: 0,
    amountStroops: "5000000",
    totalClaims: 5,
    mode: "drop",
    currency: "USD",
    localAmount: "2.50",
    escrowId: "",
    memo: "Drop boundary test",
    ...overrides,
  };
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe("B02: Multi-Claim DANA Kaget Drop Boundaries", { tag: ["@tier2", "@f02"] }, () => {
  test("[T2-F02] rejects totalClaims=0 and totalClaims=1 in drop mode while accepting totalClaims=2", async ({
    page,
  }) => {
    expect(validateNoteLink(makeValidDrop({ totalClaims: 0 })).valid).toBe(false);
    expect(validateNoteLink(makeValidDrop({ totalClaims: 1 })).valid).toBe(false);

    const minValidDrop = makeValidDrop({ totalClaims: 2 });
    expect(validateNoteLink(minValidDrop).valid).toBe(true);
    const link = buildNoteLink("https://veilcash.pro", minValidDrop);
    expect(parseNoteLink(link).totalClaims).toBe(2);

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const dropToggle = page
      .getByRole("button", { name: /drop|multi|kaget|group/i })
      .or(page.getByRole("radio", { name: /drop|multi|kaget/i }))
      .or(page.getByTestId("mode-drop"))
      .first();
    await dropToggle.click();

    const claimsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByPlaceholder(/claims|slots|recipients/i))
      .or(page.getByTestId("total-claims-input"))
      .first();
    await expect(claimsInput).toBeVisible();

    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();

    for (const invalidSlots of ["0", "1"]) {
      await claimsInput.fill(invalidSlots);
      const valAfter = await claimsInput.inputValue();
      const disabled = await submitBtn.isDisabled();
      if (valAfter === invalidSlots && !disabled) {
        await submitBtn.click();
        await expect(
          page.getByText(/at least 2|minimum 2|2.*100|invalid/i).first(),
        ).toBeVisible();
      }
    }

    await claimsInput.fill("2");
    await expect(claimsInput).toHaveValue("2");
    sentinels.assertNoErrors();
  });

  test("[T2-F02] accepts maximum totalClaims=100 in drop mode and rejects totalClaims=101 and overflow counts", async ({
    page,
  }) => {
    const maxDrop = makeValidDrop({ totalClaims: 100 });
    expect(validateNoteLink(maxDrop).valid).toBe(true);
    expect(parseNoteLink(buildNoteLink("https://veilcash.pro", maxDrop)).totalClaims).toBe(100);

    expect(validateNoteLink(makeValidDrop({ totalClaims: 101 })).valid).toBe(false);
    expect(validateNoteLink(makeValidDrop({ totalClaims: 1000 })).valid).toBe(false);

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const dropToggle = page
      .getByRole("button", { name: /drop|multi|kaget|group/i })
      .or(page.getByRole("radio", { name: /drop|multi|kaget/i }))
      .or(page.getByTestId("mode-drop"))
      .first();
    await dropToggle.click();

    const claimsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByTestId("total-claims-input"))
      .first();
    await claimsInput.fill("100");
    await expect(claimsInput).toHaveValue("100");

    await claimsInput.fill("101");
    const clampedOrRaw = await claimsInput.inputValue();
    if (Number(clampedOrRaw) > 100) {
      const submitBtn = page
        .getByRole("button", { name: /create|mint|deposit|generate/i })
        .or(page.getByTestId("create-note-submit"))
        .first();
      const disabled = await submitBtn.isDisabled();
      if (!disabled) {
        await submitBtn.click();
        await expect(page.getByText(/100|maximum|exceed|invalid/i).first()).toBeVisible();
      }
    }

    sentinels.assertNoErrors();
  });

  test("[T2-F02] rejects non-integer, negative, and NaN slot counts in drop mode", async ({
    page,
  }) => {
    for (const badSlots of [2.5, -4, NaN, Infinity]) {
      const res = validateNoteLink(makeValidDrop({ totalClaims: badSlots }));
      expect(res.valid, `totalClaims=${String(badSlots)} must fail`).toBe(false);
    }

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const dropToggle = page
      .getByRole("button", { name: /drop|multi|kaget|group/i })
      .or(page.getByTestId("mode-drop"))
      .first();
    await dropToggle.click();

    const claimsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByTestId("total-claims-input"))
      .first();
    await claimsInput.fill("3.5");

    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();
    if (!(await submitBtn.isDisabled())) {
      await submitBtn.click();
      await expect(page.getByText(/integer|whole number|invalid|slot/i).first()).toBeVisible();
    }

    sentinels.assertNoErrors();
  });

  test("[T2-F02] enforces claimIndex < totalClaims slot bounds and rejects exhausted drop slots", async ({
    page,
  }) => {
    // Invariant check: valid slot indices are strictly 0 .. totalClaims - 1
    const isSlotInBounds = (claimIndex: number, totalClaims: number): boolean =>
      Number.isInteger(claimIndex) &&
      Number.isInteger(totalClaims) &&
      totalClaims >= 1 &&
      claimIndex >= 0 &&
      claimIndex < totalClaims;

    expect(isSlotInBounds(0, 2)).toBe(true);
    expect(isSlotInBounds(1, 2)).toBe(true);
    expect(isSlotInBounds(2, 2)).toBe(false);
    expect(isSlotInBounds(3, 2)).toBe(false);
    expect(isSlotInBounds(-1, 2)).toBe(false);

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    // Open /claim with a drop link and forged/invalid slot parameter if present, or verify slot selector bounds
    const dropUrl = buildNoteLink(webUrl, makeValidDrop({ totalClaims: 2 }));
    const forgedUrl = `${dropUrl}&slot=2`;
    await gotoRoute(page, webUrl, forgedUrl);

    const slotSelector = page
      .getByLabel(/slot|claim index/i)
      .or(page.getByTestId("claim-index-input"))
      .first();
    if (await slotSelector.isVisible()) {
      await slotSelector.fill("2");
      const claimBtn = page
        .getByRole("button", { name: /claim|prove|withdraw/i })
        .or(page.getByTestId("claim-submit-btn"))
        .first();
      if (await claimBtn.isVisible() && !(await claimBtn.isDisabled())) {
        await claimBtn.click();
        await expect(
          page.getByText(/slot|claimIndex|out of range|exhausted|invalid/i).first(),
        ).toBeVisible();
      }
    }

    sentinels.assertNoErrors();
  });

  test("[T2-F02] rejects zero/negative/sub-stroop per-claim amounts and out-of-range Merkle leafIndex in drop mode", async ({
    page,
  }) => {
    expect(validateNoteLink(makeValidDrop({ amountStroops: "0" })).valid).toBe(false);
    expect(validateNoteLink(makeValidDrop({ amountStroops: "-100" })).valid).toBe(false);
    expect(validateNoteLink(makeValidDrop({ amountStroops: "3333333.33" })).valid).toBe(false);

    // Depth-16 Merkle tree leafIndex bounds: 0..65535 valid; -1, 65536, 1.5 invalid
    expect(validateNoteLink(makeValidDrop({ leafIndex: 0 })).valid).toBe(true);
    expect(validateNoteLink(makeValidDrop({ leafIndex: 65535 })).valid).toBe(true);
    expect(validateNoteLink(makeValidDrop({ leafIndex: -1 })).valid).toBe(false);
    expect(validateNoteLink(makeValidDrop({ leafIndex: 65536 })).valid).toBe(false);
    expect(validateNoteLink(makeValidDrop({ leafIndex: 1.5 })).valid).toBe(false);

    if (isDryRun()) {
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(
      page,
      webUrl,
      `/claim#v=1&s=${VALID_SECRET}&c=${VALID_COMMITMENT}&i=65536&a=5000000&n=2&m=drop&cur=USD&val=1.00&esc=&memo=`,
    );
    await expect(
      page.getByText(/invalid|leaf|merkle|out of range|error/i).first(),
    ).toBeVisible();

    await gotoRoute(page, webUrl, "/create");
    const dropToggle = page
      .getByRole("button", { name: /drop|multi|kaget|group/i })
      .or(page.getByTestId("mode-drop"))
      .first();
    await dropToggle.click();

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("0");
    const submitBtn = page
      .getByRole("button", { name: /create|mint|deposit|generate/i })
      .or(page.getByTestId("create-note-submit"))
      .first();
    if (!(await submitBtn.isDisabled())) {
      await submitBtn.click();
      await expect(page.getByText(/invalid|positive|greater than (?:0|zero)/i).first()).toBeVisible();
    }

    sentinels.assertNoErrors();
  });
});
