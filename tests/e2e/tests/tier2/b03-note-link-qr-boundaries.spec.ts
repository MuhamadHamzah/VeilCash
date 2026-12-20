import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getConfig, isDryRun } from "../../src/config";
import {
  attachErrorSentinels,
  decodeQrFromSelector,
  gotoRoute,
} from "../../src/helpers/browser";
import {
  buildNoteLink,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import { startStaticServer } from "../../src/helpers/static-server";

const VALID_SECRET = "21".repeat(32);
const VALID_COMMITMENT = "43".repeat(32);

function makePayload(overrides: Partial<NoteLinkPayload> = {}): NoteLinkPayload {
  return {
    version: 1,
    secret: VALID_SECRET,
    commitment: VALID_COMMITMENT,
    leafIndex: 4,
    amountStroops: "10000000",
    totalClaims: 1,
    mode: "voucher",
    currency: "USD",
    localAmount: "1.00",
    escrowId: "",
    memo: "Safe memo",
    ...overrides,
  };
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe(
  "B03: Banknote, Note Link, QR & Print Boundaries",
  { tag: ["@tier2", "@f03"] },
  () => {
    test("[T2-F03] rejects missing, malformed, and truncated #note= and #v=1 fragments", async ({
      page,
    }) => {
      const malformedLinks = [
        "https://veilcash.pro/claim",
        "https://veilcash.pro/claim#",
        "https://veilcash.pro/claim#note=not-valid-base64!!!",
        "https://veilcash.pro/claim#note=eyJ2Ijox",
        `https://veilcash.pro/claim#note=${Buffer.from("{}").toString("base64url")}`,
        "https://veilcash.pro/claim#v=1&s=deadbeef",
        `https://veilcash.pro/claim#v=1&s=${VALID_SECRET}&a=10000000&n=1&m=voucher&cur=USD&val=1.00`,
        `https://veilcash.pro/claim#v=1&s=${VALID_SECRET}&c=${VALID_COMMITMENT}&i=0&n=1&m=voucher&cur=USD&val=1.00`,
      ];

      for (const badUrl of malformedLinks) {
        expect(() => parseNoteLink(badUrl), `Expected parseNoteLink to reject ${badUrl}`).toThrow();
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      for (const route of [
        "/claim",
        "/claim#",
        "/claim#note=eyJ2Ijox",
        "/claim#v=1&s=deadbeef",
      ]) {
        await gotoRoute(page, webUrl, route);
        await expect(
          page.getByText(/paste|enter.*link|invalid|missing|corrupt|claim/i).first(),
        ).toBeVisible();
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F03] rejects secret leaked in ? query string parameters (?s=, ?secret=, ?v=1, ?note=)", async ({
      page,
    }) => {
      const validHash = new URL(buildNoteLink("https://veilcash.pro", makePayload())).hash;

      for (const query of [
        `?s=${VALID_SECRET}`,
        `?secret=${VALID_SECRET}`,
        `?v=1&s=${VALID_SECRET}`,
        "?note=eyJ2IjoxfQ",
      ]) {
        expect(() => parseNoteLink(`https://veilcash.pro/claim${query}${validHash}`)).toThrow(
          /query string/i,
        );
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, `/claim?s=${VALID_SECRET}${validHash}`);

      await expect(
        page.getByText(/security|query|fragment|invalid|leak|hash/i).first(),
      ).toBeVisible();
      const claimBtn = page
        .getByRole("button", { name: /claim|prove|withdraw|settle/i })
        .or(page.getByTestId("claim-submit-btn"))
        .first();
      if (await claimBtn.isVisible()) {
        expect(await claimBtn.isDisabled()).toBe(true);
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F03] rejects oversized memo >280 chars and neutralizes XSS payloads and URL-unsafe chars in memo", async ({
      page,
    }) => {
      expect(validateNoteLink(makePayload({ memo: "Z".repeat(281) })).valid).toBe(false);

      const xssScript = `<script>window.__xss=1</script>`;
      const xssImg = `"><img src=x onerror="window.__xss=2">`;
      const unsafeChars = `A&B=C?D#E + 100% 🎉`;

      for (const memo of [xssScript, xssImg, unsafeChars]) {
        const built = buildNoteLink("https://veilcash.pro", makePayload({ memo }));
        expect(new URL(built).search).toBe("");
        const parsed = parseNoteLink(built);
        expect(parsed.memo).toBe(memo);
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      let dialogTriggered = false;
      page.on("dialog", async (dialog) => {
        dialogTriggered = true;
        await dialog.dismiss();
      });

      const xssLink = buildNoteLink(webUrl, makePayload({ memo: xssImg }));
      await gotoRoute(page, webUrl, xssLink);
      await expect(page.getByText(/onerror=|__xss/i).first()).toBeVisible();
      const xssFlag = await page.evaluate(
        () => (window as unknown as { __xss?: unknown }).__xss,
      );
      expect(xssFlag).toBeUndefined();
      expect(dialogTriggered).toBe(false);

      const unsafeLink = buildNoteLink(webUrl, makePayload({ memo: unsafeChars }));
      await gotoRoute(page, webUrl, unsafeLink);
      await expect(page.getByText(unsafeChars).first()).toBeVisible();

      sentinels.assertNoErrors();
    });

    test("[T2-F03] parses #note= compatibility fragments (base64url JSON & params) and preserves #fragment on /claim/", async ({
      page,
    }) => {
      const payload = makePayload({ memo: "Compat #note check" });
      const b64Json = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
      const fromJson = parseNoteLink(`https://veilcash.pro/claim/#note=${b64Json}`);
      expect(fromJson).toEqual(payload);

      const rawParams = new URLSearchParams({
        v: "1",
        s: payload.secret,
        c: payload.commitment,
        i: String(payload.leafIndex),
        a: payload.amountStroops,
        n: String(payload.totalClaims),
        m: "0",
        cur: payload.currency,
        val: payload.localAmount,
        esc: payload.escrowId,
        memo: payload.memo,
      }).toString();
      const b64Params = Buffer.from(rawParams, "utf8").toString("base64url");
      expect(parseNoteLink(`https://veilcash.pro/claim#note=${b64Params}`)).toEqual(payload);
      expect(parseNoteLink(`https://veilcash.pro/claim#note=${encodeURIComponent(rawParams)}`)).toEqual(
        payload,
      );

      const trailingUrl = buildNoteLink("https://veilcash.pro/claim/", payload);
      expect(new URL(trailingUrl).pathname).toBe("/claim");

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, `/claim/#note=${b64Json}`);
      const hashAfter = await page.evaluate(() => window.location.hash);
      expect(hashAfter).toContain("note=");
      await expect(page.getByText("Compat #note check").first()).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F03] handles max-length 280-char memo + escrowId in QR payloads and returns null safely on non-QR element", async ({
      page,
    }) => {
      const maxPayload = makePayload({
        memo: "Q".repeat(280),
        escrowId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
      });
      const built = buildNoteLink("https://veilcash.pro", maxPayload);
      expect(built.length).toBeLessThan(800);
      expect(parseNoteLink(built)).toEqual(maxPayload);

      if (isDryRun()) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
        let closeServer: (() => Promise<void>) | undefined;
        try {
          fs.writeFileSync(
            path.join(tmpDir, "index.html"),
            `<!doctype html><html><body><svg id="not-a-qr" width="120" height="120" xmlns="http://www.w3.org/2000/svg"><rect width="120" height="120" fill="#ffffff"/><circle cx="60" cy="60" r="24" fill="#111111"/></svg></body></html>`,
            "utf8",
          );
          const srv = await startStaticServer(tmpDir, 0);
          closeServer = srv.close;

          const sentinels = attachErrorSentinels(page);
          await gotoRoute(page, srv.url, "/");
          const decoded = await decodeQrFromSelector(page, "#not-a-qr");
          expect(decoded).toBeNull();
          sentinels.assertNoErrors();
        } finally {
          if (closeServer) {
            await closeServer();
          }
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/");
      const nonQrDecoded = await decodeQrFromSelector(page, "main, header, h1");
      expect(nonQrDecoded).toBeNull();

      await gotoRoute(page, webUrl, buildNoteLink(webUrl, maxPayload));
      await expect(page.getByText("Q".repeat(40)).first()).toBeVisible();
      sentinels.assertNoErrors();
    });
  },
);
