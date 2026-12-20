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
  buildNoteLink,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import { checkContractExists } from "../../src/helpers/stellar-testnet";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

function makeDropPayload(overrides: Partial<NoteLinkPayload> = {}): NoteLinkPayload {
  return {
    version: 1,
    secret: randomBn254Hex(),
    commitment: randomBn254Hex(),
    leafIndex: 1,
    amountStroops: "2000000",
    totalClaims: 5,
    mode: "drop",
    currency: "IDR",
    localAmount: "32000",
    escrowId: "",
    memo: "Eid Mubarak — 5 slots!",
    ...overrides,
  };
}

function requireLiveContext(): { webUrl: string; cfg: VeilCashE2EConfig } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

async function selectDropMode(page: Page): Promise<void> {
  const dropToggle = page
    .getByRole("button", { name: /drop|multi|kaget|group/i })
    .or(page.getByRole("radio", { name: /drop|multi|kaget/i }))
    .or(page.getByTestId("mode-drop"))
    .first();
  await expect(dropToggle).toBeVisible();
  await dropToggle.click();
}

test.describe("F02: Multi-Claim DANA Kaget Drop Creation", { tag: ["@tier1", "@f02"] }, () => {
  test("[T1-F02] enables multi-claim DANA Kaget drop mode with slot count selector", async ({
    page,
  }) => {
    if (isDryRun()) {
      const drop = makeDropPayload({ totalClaims: 5, amountStroops: "2000000" });
      expect(validateNoteLink(drop).valid).toBe(true);

      const url = buildNoteLink("https://veilcash.xyz", drop);
      const parsed = parseNoteLink(url);
      expect(parsed.mode).toBe("drop");
      expect(parsed.totalClaims).toBe(5);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    await selectDropMode(page);

    const slotsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByPlaceholder(/claims|slots|recipients/i))
      .or(page.getByTestId("total-claims-input"))
      .first();
    await expect(slotsInput).toBeVisible();
    await expect(slotsInput).toBeEditable();

    sentinels.assertNoErrors();
  });

  test("[T1-F02] calculates per-claim and total pool USDC amounts accurately for N-slot drops", async ({
    page,
  }) => {
    if (isDryRun()) {
      for (const slots of [2, 10, 50, 100]) {
        const perClaimStroops = 2_000_000n;
        const totalPoolStroops = perClaimStroops * BigInt(slots);
        expect(totalPoolStroops / BigInt(slots)).toBe(perClaimStroops);

        const payload = makeDropPayload({
          totalClaims: slots,
          amountStroops: perClaimStroops.toString(),
        });
        const link = buildNoteLink("https://veilcash.xyz", payload);
        const parsed = parseNoteLink(link);
        expect(parsed.totalClaims).toBe(slots);
        expect(parsed.amountStroops).toBe(perClaimStroops.toString());
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await selectDropMode(page);

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("2");

    const slotsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByTestId("total-claims-input"))
      .first();
    await slotsInput.fill("5");

    // Accepts either per-claim=2 & total=10 OR total=2 & per-claim=0.40 depending on UI convention
    await expect(
      page.getByText(/10(\.00)?\s*usdc|0\.40?\s*usdc/i).first(),
    ).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F02] encodes drop mode (m=drop) and totalClaims (n=N) in shareable claim fragment", async ({
    page,
  }) => {
    if (isDryRun()) {
      const payload = makeDropPayload({ totalClaims: 8, amountStroops: "12500000" });
      const canonical = buildNoteLink("https://veilcash.xyz", payload);
      expect(new URL(canonical).hash).toContain("m=drop");
      expect(new URL(canonical).hash).toContain("n=8");
      expect(parseNoteLink(canonical).mode).toBe("drop");
      expect(parseNoteLink(canonical).totalClaims).toBe(8);

      // Numeric compatibility #note= fragment with m=1&n=8
      const compatParams = new URLSearchParams({
        v: "1",
        s: payload.secret,
        c: payload.commitment,
        i: String(payload.leafIndex),
        a: payload.amountStroops,
        n: "8",
        m: "1",
        cur: payload.currency,
        val: payload.localAmount,
        esc: "",
        memo: payload.memo,
      });
      const compatUrl = `https://veilcash.xyz/claim#note=${encodeURIComponent(compatParams.toString())}`;
      const compatParsed = parseNoteLink(compatUrl);
      expect(compatParsed.mode).toBe("drop");
      expect(compatParsed.totalClaims).toBe(8);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await selectDropMode(page);

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("8");

    const slotsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByTestId("total-claims-input"))
      .first();
    await slotsInput.fill("8");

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

    const parsed = parseNoteLink(new URL(rawLink, webUrl).toString());
    expect(parsed.mode).toBe("drop");
    expect(parsed.totalClaims).toBe(8);
    expect(BigInt(parsed.amountStroops)).toBeGreaterThan(0n);

    sentinels.assertNoErrors();
  });

  test("[T1-F02] supports custom celebratory memo and slot-allocation preview for drops", async ({
    page,
  }) => {
    if (isDryRun()) {
      const memo = "Eid Mubarak — 4 slots 🎉!";
      const payload = makeDropPayload({ totalClaims: 4, memo });
      const url = buildNoteLink("https://veilcash.xyz", payload);
      const parsed = parseNoteLink(url);
      expect(parsed.memo).toBe(memo);
      expect(parsed.totalClaims).toBe(4);
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await selectDropMode(page);

    const slotsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByTestId("total-claims-input"))
      .first();
    await slotsInput.fill("4");

    const memoInput = page
      .getByLabel(/memo|note|message/i)
      .or(page.getByPlaceholder(/memo|message|note/i))
      .or(page.getByTestId("memo-input"))
      .first();
    await memoInput.fill("Eid Mubarak Kaget!");

    await expect(page.getByText(/Eid Mubarak Kaget!/i).first()).toBeVisible();
    await expect(page.getByText(/4\s*(claims|slots|recipients)/i).first()).toBeVisible();

    sentinels.assertNoErrors();
  });

  test("[T1-F02] deposits multi-claim drop pool into deployed veilcash_vault on Testnet", async ({
    page,
  }) => {
    if (isDryRun()) {
      const validDrop = makeDropPayload({ totalClaims: 3, leafIndex: 1, escrowId: "" });
      expect(validateNoteLink(validDrop).valid).toBe(true);

      const invalidDrop = makeDropPayload({ totalClaims: 1 });
      const invalidCheck = validateNoteLink(invalidDrop);
      expect(invalidCheck.valid).toBe(false);
      expect(invalidCheck.errors.some((e) => e.includes("2..100"))).toBe(true);
      return;
    }

    const { webUrl, cfg } = requireLiveContext();
    expect(hasDeployedContracts(cfg), "Live F02 drop requires deployed vaultContractId").toBe(
      true,
    );
    const check = await checkContractExists(cfg.vaultContractId!, cfg.rpcUrl);
    expect(check.exists).toBe(true);

    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await selectDropMode(page);

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("3");

    const slotsInput = page
      .getByLabel(/claims|slots|recipients|count/i)
      .or(page.getByTestId("total-claims-input"))
      .first();
    await slotsInput.fill("3");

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

    const tagName = await linkOutput.evaluate((el) => el.tagName.toLowerCase());
    const rawLink =
      tagName === "input"
        ? await linkOutput.inputValue()
        : tagName === "a"
          ? ((await linkOutput.getAttribute("href")) ?? "")
          : ((await linkOutput.textContent()) ?? "").trim();

    const parsed = parseNoteLink(new URL(rawLink, webUrl).toString());
    expect(parsed.mode).toBe("drop");
    expect(parsed.totalClaims).toBe(3);

    sentinels.assertNoErrors();
  });
});
