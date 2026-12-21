import { test, expect, type Page } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getConfig, isDryRun, type VeilCashE2EConfig } from "../../src/config";
import {
  attachErrorSentinels,
  decodeQrFromSelector,
  gotoRoute,
} from "../../src/helpers/browser";
import {
  buildNoteLink,
  parseNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import { startStaticServer } from "../../src/helpers/static-server";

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
    leafIndex: 2,
    amountStroops: "25000000",
    totalClaims: 1,
    mode: "voucher",
    currency: "USD",
    localAmount: "25.00",
    escrowId: "",
    memo: "Banknote gift #1",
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

test.describe("F03: Interactive Banknote Card, QR, Share & Print", { tag: ["@tier1", "@f03"] }, () => {
  test("[T1-F03] renders interactive banknote card displaying denomination, mode, currency, and memo", async ({
    page,
  }) => {
    const sample = makeSampleNote({
      amountStroops: "250000000",
      currency: "EUR",
      localAmount: "23.15",
      mode: "voucher",
      memo: "Banknote gift #1",
    });

    if (isDryRun()) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          `<!doctype html><html><body>
            <article data-testid="banknote-card">
              <span>25.00 USDC</span>
              <span>Voucher</span>
              <span>23.15 EUR</span>
              <p>Banknote gift #1</p>
            </article>
          </body></html>`,
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;
        const sentinels = attachErrorSentinels(page);
        await gotoRoute(page, srv.url, "/");
        const card = page.getByTestId("banknote-card");
        await expect(card).toContainText("25.00 USDC");
        await expect(card).toContainText("Voucher");
        await expect(card).toContainText("23.15 EUR");
        await expect(card).toContainText("Banknote gift #1");
        sentinels.assertNoErrors();
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    const noteUrl = buildNoteLink(webUrl, sample);
    await gotoRoute(page, webUrl, `/claim${new URL(noteUrl).hash}`);

    const card = page.getByTestId("banknote-card");
    await expect(card).toBeVisible();
    await expect(card).toContainText(/25(\.00)?/);
    await expect(card).toContainText(/EUR/i);
    await expect(card).toContainText(/voucher/i);
    await expect(card).toContainText("Banknote gift #1");

    sentinels.assertNoErrors();
  });

  test("[T1-F03] renders scannable QR code whose decoded payload equals the generated # claim link", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpDir, "qr.svg"),
          `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#fff"/></svg>`,
          "utf8",
        );
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          `<!doctype html><html><body><img id="qr-img" src="/qr.svg" width="80" height="80" alt="QR" /></body></html>`,
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;

        const svgRes = await fetch(`${srv.url}/qr.svg`);
        expect(svgRes.status).toBe(200);
        expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");

        const sentinels = attachErrorSentinels(page);
        await gotoRoute(page, srv.url, "/");
        // Verifies PNG screenshot + jsQR pipeline executes cleanly on rendered asset
        const decoded = await decodeQrFromSelector(page, "#qr-img");
        expect(decoded).toBeNull();
        sentinels.assertNoErrors();
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return;
    }

    test.setTimeout(120_000);
    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await connectQuickUsdcWallet(page);

    const amountInput = page.getByTestId("amount-input");
    await amountInput.fill("2");

    const submitBtn = page.getByTestId("create-note-submit");
    await submitBtn.click();

    const linkOutput = page.getByTestId("claim-link-output");
    await expect(linkOutput).toBeVisible({ timeout: 90_000 });
    const rawLink = await linkOutput.inputValue();

    const qrSelector = '[data-testid="note-qr"] img';
    await expect(page.locator(qrSelector)).toBeVisible({ timeout: 15_000 });
    const decoded = await decodeQrFromSelector(page, qrSelector);
    expect(decoded, "Rendered QR code must decode cleanly").toBeTruthy();

    const parsedDisplay = parseNoteLink(new URL(rawLink, webUrl).toString());
    const parsedQr = parseNoteLink(new URL(decoded!, webUrl).toString());
    expect(parsedQr).toEqual(parsedDisplay);

    sentinels.assertNoErrors();
  });

  test("[T1-F03] exposes WhatsApp and Telegram share links with URL-encoded claim URL", async ({
    page,
  }) => {
    if (isDryRun()) {
      const payload = makeSampleNote({ memo: "WhatsApp & Telegram test" });
      const claimUrl = buildNoteLink("https://veilcash.pro", payload);
      const waHref = `https://wa.me/?text=${encodeURIComponent(`Claim your VeilCash note: ${claimUrl}`)}`;
      const tgHref = `https://t.me/share/url?url=${encodeURIComponent(claimUrl)}&text=${encodeURIComponent("VeilCash Note")}`;

      const waText = decodeURIComponent(new URL(waHref).searchParams.get("text") ?? "");
      expect(waText).toContain("#v=1&");
      const tgUrl = new URL(tgHref).searchParams.get("url") ?? "";
      expect(new URL(tgUrl).search).toBe("");
      expect(parseNoteLink(tgUrl)).toEqual(payload);
      return;
    }

    test.setTimeout(120_000);
    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await connectQuickUsdcWallet(page);

    const amountInput = page.getByTestId("amount-input");
    await amountInput.fill("2");

    const submitBtn = page.getByTestId("create-note-submit");
    await submitBtn.click();

    await expect(page.getByTestId("claim-link-output")).toBeVisible({ timeout: 90_000 });

    const waLink = page.locator('a[href*="wa.me"]').first();
    const tgLink = page.locator('a[href*="t.me/share"]').first();

    await expect(waLink).toBeVisible({ timeout: 15_000 });
    await expect(tgLink).toBeVisible({ timeout: 15_000 });

    const waHref = await waLink.getAttribute("href");
    const tgHref = await tgLink.getAttribute("href");
    expect(waHref).toBeTruthy();
    expect(tgHref).toBeTruthy();
    expect(decodeURIComponent(waHref!)).toContain("#");
    expect(decodeURIComponent(tgHref!)).toContain("#");

    sentinels.assertNoErrors();
  });

  test("[T1-F03] provides one-click copy-link button that copies valid # claim URL", async ({
    page,
    context,
  }) => {
    if (isDryRun()) {
      const payload = makeSampleNote({ memo: "Clipboard & slash normalize" });
      const normalized = buildNoteLink("https://veilcash.pro/claim/", payload);
      expect(new URL(normalized).pathname).toBe("/claim");
      expect(new URL(normalized).search).toBe("");
      expect(parseNoteLink(normalized)).toEqual(payload);
      return;
    }

    test.setTimeout(120_000);
    const { webUrl } = requireLiveContext();
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");
    await connectQuickUsdcWallet(page);

    const amountInput = page.getByTestId("amount-input");
    await amountInput.fill("2");

    const submitBtn = page.getByTestId("create-note-submit");
    await submitBtn.click();

    await expect(page.getByTestId("claim-link-output")).toBeVisible({ timeout: 90_000 });
    const copyBtn = page.getByTestId("copy-claim-link");
    await expect(copyBtn).toBeVisible({ timeout: 15_000 });
    await copyBtn.click();

    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    const parsed = parseNoteLink(new URL(clipboardText.trim(), webUrl).toString());
    expect(parsed.version).toBe(1);

    sentinels.assertNoErrors();
  });

  test("[T1-F03] renders clean @media print layout preserving banknote card & QR for offline print", async ({
    page,
  }) => {
    if (isDryRun()) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      let closeServer: (() => Promise<void>) | undefined;
      try {
        fs.writeFileSync(
          path.join(tmpDir, "print.css"),
          `@media print { .no-print { display: none !important; } }`,
          "utf8",
        );
        fs.writeFileSync(
          path.join(tmpDir, "index.html"),
          `<!doctype html><html><head><link rel="stylesheet" href="/print.css"></head><body>
            <nav class="no-print">Nav</nav>
            <article data-testid="banknote-card">25.00 USDC</article>
          </body></html>`,
          "utf8",
        );
        const srv = await startStaticServer(tmpDir, 0);
        closeServer = srv.close;

        const cssRes = await fetch(`${srv.url}/print.css`);
        expect(cssRes.status).toBe(200);
        expect(cssRes.headers.get("content-type")).toBe("text/css; charset=utf-8");

        const sentinels = attachErrorSentinels(page);
        await gotoRoute(page, srv.url, "/");
        await page.emulateMedia({ media: "print" });
        await expect(page.getByTestId("banknote-card")).toBeVisible();
        await expect(page.locator(".no-print")).toBeHidden();
        sentinels.assertNoErrors();
      } finally {
        if (closeServer) await closeServer();
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    const noteUrl = buildNoteLink(webUrl, makeSampleNote());
    await gotoRoute(page, webUrl, `/claim${new URL(noteUrl).hash}`);

    await page.emulateMedia({ media: "print" });

    const card = page.getByTestId("banknote-card");
    await expect(card).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2,
    );
    expect(overflow).toBe(false);

    sentinels.assertNoErrors();
  });
});
