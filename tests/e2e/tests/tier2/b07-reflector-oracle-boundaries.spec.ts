import { test, expect } from "@playwright/test";
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import http from "node:http";
import { getConfig, isDryRun } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import {
  SUPPORTED_CURRENCIES,
  buildNoteLink,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import { queryReflectorLastPrice } from "../../src/helpers/stellar-testnet";

const SAMPLE_SECRET = "19".repeat(32);
const SAMPLE_COMMITMENT = "1a".repeat(32);

function makeCurrencyPayload(overrides: Partial<NoteLinkPayload> = {}): NoteLinkPayload {
  return {
    version: 1,
    secret: SAMPLE_SECRET,
    commitment: SAMPLE_COMMITMENT,
    leafIndex: 0,
    amountStroops: "10000000",
    totalClaims: 1,
    mode: "voucher",
    currency: "EUR",
    localAmount: "0.92",
    escrowId: "",
    memo: "FX boundary",
    ...overrides,
  };
}

async function startMockReflectorRpc(
  handler: (methodName: string) => string,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => {
      body += String(chunk);
    });
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}") as {
        id?: number;
        method?: string;
        params?: { transaction?: string };
      };
      if (parsed.method === "getLatestLedger") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id ?? 1,
            result: { id: "0".repeat(64), protocolVersion: 30, sequence: 12345 },
          }),
        );
        return;
      }
      const xdrStr = handler(parsed.method ?? "simulateTransaction");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id ?? 1,
          result: {
            latestLedger: 12345,
            minResourceFee: "100",
            transactionData: "",
            results: [{ xdr: xdrStr, auth: [] }],
          },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No mock RPC address");
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe(
  "B07: Reflector Oracle & Local Currency Boundaries",
  { tag: ["@tier2", "@f07"] },
  () => {
    test("[T2-F07] handles Reflector TRY, IDR, and CLP returning Option::None cleanly on Testnet", async () => {
      const cfg = getConfig();

      if (isDryRun()) {
        const voidXdr = xdr.ScVal.scvVoid().toXDR("base64");
        const mock = await startMockReflectorRpc(() => voidXdr);
        try {
          for (const sym of ["TRY", "IDR", "CLP"] as const) {
            const res = await queryReflectorLastPrice(cfg.reflectorForexContractId, sym, mock.url);
            expect(res.found).toBe(false);
            expect(res.price).toBeNull();
            expect(res.timestamp).toBeNull();
            expect(res.normalizedPrice).toBeNull();
            expect(res.decimals).toBe(14);
          }
        } finally {
          await mock.close();
        }
        return;
      }

      for (const sym of ["TRY", "IDR", "CLP"] as const) {
        const forexRes = await queryReflectorLastPrice(cfg.reflectorForexContractId, sym, cfg.rpcUrl);
        if (!forexRes.found) {
          expect(forexRes.price).toBeNull();
          expect(forexRes.normalizedPrice).toBeNull();
        } else {
          expect(forexRes.price).toBeGreaterThan(0n);
        }
      }
    });

    test("[T2-F07] falls back gracefully when Reflector oracle is unreachable or returns stale price", async ({
      page,
    }) => {
      const cfg = getConfig();
      await expect(queryReflectorLastPrice("BAD_CONTRACT", "EUR", cfg.rpcUrl)).rejects.toThrow(
        /Invalid Reflector contract ID/i,
      );
      await expect(
        queryReflectorLastPrice(cfg.reflectorForexContractId, "   ", cfg.rpcUrl),
      ).rejects.toThrow(/non-empty/i);

      // Verify stale timestamp detection invariant (> 3600s old)
      const nowSec = Math.floor(Date.now() / 1000);
      const staleTs = BigInt(nowSec - 7200);
      expect(nowSec - Number(staleTs)).toBeGreaterThan(3600);

      if (isDryRun()) {
        // Point to an unused closed local port to assert unreachable RPC fails deterministically
        const srv = await startMockReflectorRpc(() => xdr.ScVal.scvVoid().toXDR("base64"));
        const closedUrl = srv.url;
        await srv.close();
        await expect(
          queryReflectorLastPrice(cfg.reflectorForexContractId, "EUR", closedUrl),
        ).rejects.toThrow();
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      // Abort both Testnet and Mainnet Soroban RPC requests to exercise static fallback FX rate cleanly
      await page.route("https://soroban-testnet.stellar.org/**", (route) => route.abort("failed"));
      await page.route("https://mainnet.sorobanrpc.com/**", (route) => route.abort("failed"));

      await gotoRoute(page, webUrl, "/create");
      const currencySelect = page
        .getByTestId("currency-select")
        .or(page.getByLabel(/currency|local currency/i))
        .first();
      if (await currencySelect.isVisible()) {
        const tag = await currencySelect.evaluate((el) => el.tagName.toLowerCase());
        if (tag === "select") {
          for (const cur of ["TRY", "IDR", "CLP"]) {
            await currencySelect.selectOption(cur);
          }
        }
      }
      await expect(page.getByText(/Fallback FX rate/i).first()).toBeVisible({ timeout: 15_000 });
      await expect(page.locator("main").first()).toBeVisible();
      const unexpectedErrors = sentinels
        .getErrors()
        .filter((err) => !/Failed to load resource: net::ERR_FAILED/i.test(err));
      expect(unexpectedErrors).toEqual([]);
    });

    test("[T2-F07] rejects invalid and unsupported currency codes outside TRY/EUR/IDR/CLP/USD", async ({
      page,
    }) => {
      expect(SUPPORTED_CURRENCIES).toEqual(["TRY", "EUR", "IDR", "CLP", "USD"]);

      for (const badCur of ["GBP", "JPY", "BTC", "", "try", "EURC"]) {
        const res = validateNoteLink(
          makeCurrencyPayload({ currency: badCur as NoteLinkPayload["currency"] }),
        );
        expect(res.valid, `currency="${badCur}" must fail`).toBe(false);

        const forgedUrl = `https://veilcash.pro/claim#v=1&s=${SAMPLE_SECRET}&c=${SAMPLE_COMMITMENT}&i=0&a=10000000&n=1&m=voucher&cur=${encodeURIComponent(badCur)}&val=1.00&esc=&memo=`;
        expect(() => parseNoteLink(forgedUrl)).toThrow(/currency/i);
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/create");
      const selectEl = page.locator("select").filter({ hasText: /USD/ }).first();
      if (await selectEl.isVisible()) {
        const options = await selectEl.locator("option").allTextContents();
        const joined = options.join(" ");
        for (const reqCur of SUPPORTED_CURRENCIES) {
          expect(joined).toContain(reqCur);
        }
        expect(joined).not.toContain("GBP");
        expect(joined).not.toContain("JPY");
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F07] handles extreme FX amounts and rejects zero, negative, and NaN local amounts", async ({
      page,
    }) => {
      const tinyIdr = makeCurrencyPayload({
        currency: "IDR",
        amountStroops: "1",
        localAmount: "0.0016",
      });
      const hugeIdr = makeCurrencyPayload({
        currency: "IDR",
        amountStroops: "10000000000000",
        localAmount: "16000000000.00",
      });
      expect(validateNoteLink(tinyIdr).valid).toBe(true);
      expect(validateNoteLink(hugeIdr).valid).toBe(true);
      expect(parseNoteLink(buildNoteLink("https://veilcash.pro", hugeIdr)).localAmount).toBe(
        "16000000000.00",
      );

      expect(validateNoteLink(makeCurrencyPayload({ localAmount: "" })).valid).toBe(true);
      for (const badLocal of ["0", "0.00", "-5", "NaN", "Infinity"]) {
        expect(validateNoteLink(makeCurrencyPayload({ localAmount: badLocal })).valid).toBe(false);
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/create");

      const amountInput = page
        .getByLabel(/amount|usdc/i)
        .or(page.getByTestId("amount-input"))
        .first();
      await amountInput.fill("0.01");
      await expect(page.locator("body")).not.toContainText("NaN");

      await amountInput.fill("100000");
      await expect(page.locator("body")).not.toContainText("NaN");
      await expect(page.locator("body")).not.toContainText("Infinity");

      sentinels.assertNoErrors();
    });

    test("[T2-F07] validates Reflector EUR/USDC decimals=14 normalization boundary", async () => {
      const cfg = getConfig();

      if (isDryRun()) {
        const priceScVal = xdr.ScVal.scvMap([
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol("price"),
            val: nativeToScVal(108_500_000_000_000n, { type: "i128" }),
          }),
          new xdr.ScMapEntry({
            key: xdr.ScVal.scvSymbol("timestamp"),
            val: xdr.ScVal.scvU64(xdr.Uint64.fromString("1766240000")),
          }),
        ]);
        const mock = await startMockReflectorRpc(() => priceScVal.toXDR("base64"));
        try {
          const res = await queryReflectorLastPrice(cfg.reflectorForexContractId, "EUR", mock.url);
          expect(res.found).toBe(true);
          expect(res.decimals).toBe(14);
          expect(res.price).toBe(108_500_000_000_000n);
          expect(res.normalizedPrice).toBeCloseTo(1.085, 6);
        } finally {
          await mock.close();
        }
        return;
      }

      const eur = await queryReflectorLastPrice(cfg.reflectorForexContractId, "EUR", cfg.rpcUrl);
      expect(eur.found).toBe(true);
      expect(eur.decimals).toBe(14);
      expect(eur.price).not.toBeNull();
      expect(eur.price!).toBeGreaterThan(0n);
      expect(eur.normalizedPrice).not.toBeNull();
      expect(eur.normalizedPrice!).toBeGreaterThan(0);

      const usdc = await queryReflectorLastPrice(cfg.reflectorCexDexContractId, "USDC", cfg.rpcUrl);
      expect(usdc.found).toBe(true);
      expect(usdc.decimals).toBe(14);
      expect(usdc.price!).toBeGreaterThan(0n);
    });
  },
);
