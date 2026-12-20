import { test, expect } from "@playwright/test";
import { StrKey, xdr } from "@stellar/stellar-sdk";
import crypto from "node:crypto";
import http from "node:http";
import { getConfig, isDryRun, type VeilCashE2EConfig } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import {
  SUPPORTED_CURRENCIES,
  buildNoteLink,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
  type SupportedCurrency,
} from "../../src/helpers/note-link";
import { queryReflectorLastPrice } from "../../src/helpers/stellar-testnet";

const EXPECTED_FOREX_ID = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const EXPECTED_CEXDEX_ID = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const EXPECTED_ASSETS_ID = "CA2NWEPNC6BD5KELGJDVWWTXUE7ASDKTNQNL6DN3TGBVWFEWSVVGMUAF";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

function makeCurrencyNote(currency: SupportedCurrency, localAmount: string): NoteLinkPayload {
  return {
    version: 1,
    secret: randomBn254Hex(),
    commitment: randomBn254Hex(),
    leafIndex: 0,
    amountStroops: "10000000",
    totalClaims: 1,
    mode: "voucher",
    currency,
    localAmount,
    escrowId: "",
    memo: `FX reference ${currency}`,
  };
}

function requireLiveContext(): { webUrl: string; cfg: VeilCashE2EConfig } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

function encodeReflectorPriceScVal(priceLo: string, timestamp: string): string {
  const mapVal = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("price"),
      val: xdr.ScVal.scvI128(
        new xdr.Int128Parts({
          hi: xdr.Int64.fromString("0"),
          lo: xdr.Uint64.fromString(priceLo),
        }),
      ),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("timestamp"),
      val: xdr.ScVal.scvU64(xdr.Uint64.fromString(timestamp)),
    }),
  ]);
  return mapVal.toXDR("base64");
}

test.describe("F07: Reflector Oracle FX & Value-Lock", { tag: ["@tier1", "@f07"] }, () => {
  test("[T1-F07] lists all 5 required currencies (TRY, EUR, IDR, CLP, USD) in currency selector", async ({
    page,
  }) => {
    expect([...SUPPORTED_CURRENCIES]).toEqual(["TRY", "EUR", "IDR", "CLP", "USD"]);

    if (isDryRun()) {
      for (const cur of SUPPORTED_CURRENCIES) {
        const check = validateNoteLink(makeCurrencyNote(cur, "100.00"));
        expect(check.valid).toBe(true);
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const selector = page
      .getByLabel(/currency|local currency|fiat/i)
      .or(page.getByTestId("currency-select"))
      .first();

    if ((await selector.count()) > 0 && (await selector.isVisible())) {
      const tag = await selector.evaluate((el) => el.tagName.toLowerCase());
      if (tag === "select") {
        const optionsText = await selector.locator("option").allTextContents();
        const joined = optionsText.join(" ");
        for (const cur of SUPPORTED_CURRENCIES) {
          expect(joined).toContain(cur);
        }
      } else {
        for (const cur of SUPPORTED_CURRENCIES) {
          await expect(page.getByText(new RegExp(`\\b${cur}\\b`)).first()).toBeVisible();
        }
      }
    } else {
      for (const cur of SUPPORTED_CURRENCIES) {
        await expect(
          page
            .getByRole("button", { name: new RegExp(`\\b${cur}\\b`) })
            .or(page.getByRole("radio", { name: new RegExp(`\\b${cur}\\b`) }))
            .first(),
        ).toBeVisible();
      }
    }

    sentinels.assertNoErrors();
  });

  test("[T1-F07] queries live Reflector Testnet Forex Pulse (EUR/USD) via SEP-40", async () => {
    const cfg = getConfig({} as NodeJS.ProcessEnv);
    expect(cfg.reflectorForexContractId).toBe(EXPECTED_FOREX_ID);
    expect(StrKey.isValidContract(cfg.reflectorForexContractId)).toBe(true);

    if (isDryRun()) {
      const mockRpc = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => {
          body += c;
        });
        req.on("end", () => {
          const rpcReq = JSON.parse(body || "{}") as { id?: number; method?: string };
          if (rpcReq.method === "simulateTransaction") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: rpcReq.id ?? 1,
                result: {
                  latestLedger: 500000,
                  results: [{ xdr: encodeReflectorPriceScVal("108500000000000", "1766250000") }],
                },
              }),
            );
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpcReq.id ?? 1, result: {} }));
        });
      });

      await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockRpc.address();
        expect(addr && typeof addr !== "string").toBe(true);
        if (addr && typeof addr !== "string") {
          const res = await queryReflectorLastPrice(
            EXPECTED_FOREX_ID,
            "EUR",
            `http://127.0.0.1:${addr.port}`,
          );
          expect(res.found).toBe(true);
          expect(res.decimals).toBe(14);
          expect(res.price).toBe(108500000000000n);
          expect(res.normalizedPrice).toBeCloseTo(1.085, 6);
        }
      } finally {
        await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
      }
      return;
    }

    const liveCfg = getConfig();
    const res = await queryReflectorLastPrice(
      liveCfg.reflectorForexContractId,
      "EUR",
      liveCfg.rpcUrl,
    );
    expect(res.contractId).toBe(liveCfg.reflectorForexContractId);
    expect(res.decimals).toBe(14);
    if (res.found) {
      expect(res.price!).toBeGreaterThan(0n);
      expect(res.normalizedPrice!).toBeGreaterThan(0);
    }
  });

  test("[T1-F07] queries live Reflector Testnet External CEX/DEX & Assets Pulse feeds (USDC/XLM)", async () => {
    const cfg = getConfig({} as NodeJS.ProcessEnv);
    expect(cfg.reflectorCexDexContractId).toBe(EXPECTED_CEXDEX_ID);
    expect(cfg.reflectorAssetsContractId).toBe(EXPECTED_ASSETS_ID);
    expect(StrKey.isValidContract(cfg.reflectorCexDexContractId)).toBe(true);
    expect(StrKey.isValidContract(cfg.reflectorAssetsContractId)).toBe(true);

    if (isDryRun()) {
      const mockRpc = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => {
          body += c;
        });
        req.on("end", () => {
          const rpcReq = JSON.parse(body || "{}") as { id?: number; method?: string };
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpcReq.id ?? 1,
              result: {
                latestLedger: 500001,
                results: [{ xdr: encodeReflectorPriceScVal("100000000000000", "1766250000") }],
              },
            }),
          );
        });
      });
      await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockRpc.address();
        if (addr && typeof addr !== "string") {
          const res = await queryReflectorLastPrice(
            EXPECTED_CEXDEX_ID,
            "USDC",
            `http://127.0.0.1:${addr.port}`,
          );
          expect(res.found).toBe(true);
          expect(res.normalizedPrice).toBeCloseTo(1.0, 6);
        }
      } finally {
        await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
      }
      return;
    }

    const liveCfg = getConfig();
    const res = await queryReflectorLastPrice(
      liveCfg.reflectorCexDexContractId,
      "USDC",
      liveCfg.rpcUrl,
    );
    expect(res.contractId).toBe(liveCfg.reflectorCexDexContractId);
    expect(res.decimals).toBe(14);
    if (res.found) {
      expect(res.normalizedPrice!).toBeGreaterThan(0);
    }
  });

  test("[T1-F07] handles Testnet Option::None gracefully for emerging-market currencies (TRY, IDR, CLP)", async ({
    page,
  }) => {
    if (isDryRun()) {
      const voidXdr = xdr.ScVal.scvVoid().toXDR("base64");
      const mockRpc = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => {
          body += c;
        });
        req.on("end", () => {
          const rpcReq = JSON.parse(body || "{}") as { id?: number };
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpcReq.id ?? 1,
              result: {
                latestLedger: 500002,
                results: [{ xdr: voidXdr }],
              },
            }),
          );
        });
      });
      await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockRpc.address();
        if (addr && typeof addr !== "string") {
          for (const cur of ["TRY", "IDR", "CLP"] as const) {
            const res = await queryReflectorLastPrice(
              EXPECTED_FOREX_ID,
              cur,
              `http://127.0.0.1:${addr.port}`,
            );
            expect(res.found).toBe(false);
            expect(res.price).toBeNull();
            expect(res.normalizedPrice).toBeNull();
            expect(res.decimals).toBe(14);
          }
        }
      } finally {
        await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
      }
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const amountInput = page
      .getByLabel(/amount|usdc/i)
      .or(page.getByPlaceholder(/amount|usdc|10/i))
      .or(page.getByTestId("amount-input"))
      .first();
    await amountInput.fill("10");

    for (const cur of ["TRY", "IDR", "CLP"] as const) {
      const selectEl = page
        .getByLabel(/currency|local currency|fiat/i)
        .or(page.getByTestId("currency-select"))
        .first();
      if ((await selectEl.count()) > 0 && (await selectEl.evaluate((e) => e.tagName === "SELECT"))) {
        await selectEl.selectOption(cur);
      } else {
        await page
          .getByRole("button", { name: new RegExp(`\\b${cur}\\b`) })
          .or(page.getByRole("radio", { name: new RegExp(`\\b${cur}\\b`) }))
          .first()
          .click();
      }
      await expect(page.getByText(new RegExp(`\\b${cur}\\b`)).first()).toBeVisible();
    }

    sentinels.assertNoErrors();
  });

  test("[T1-F07] supports Reflector value-lock toggle and renders local currency reference on /claim", async ({
    page,
  }) => {
    const eurNote = makeCurrencyNote("EUR", "9.25");

    if (isDryRun()) {
      const url = buildNoteLink("https://veilcash.pro", eurNote);
      expect(new URL(url).hash).toContain("cur=EUR");
      expect(new URL(url).hash).toContain("val=9.25");
      const parsed = parseNoteLink(url);
      expect(parsed.currency).toBe("EUR");
      expect(parsed.localAmount).toBe("9.25");
      return;
    }

    const { webUrl } = requireLiveContext();
    const sentinels = attachErrorSentinels(page);
    await gotoRoute(page, webUrl, "/create");

    const lockToggle = page
      .getByRole("switch", { name: /value[- ]?lock|reflector|oracle/i })
      .or(page.getByLabel(/value[- ]?lock|reflector|oracle/i))
      .or(page.getByTestId("reflector-lock-toggle"))
      .first();
    if ((await lockToggle.count()) > 0 && (await lockToggle.isVisible())) {
      await lockToggle.click();
    }

    const claimUrl = buildNoteLink(webUrl, eurNote);
    await gotoRoute(page, webUrl, `/claim${new URL(claimUrl).hash}`);
    await expect(page.getByText(/9\.25/).first()).toBeVisible();
    await expect(page.getByText(/EUR/i).first()).toBeVisible();

    sentinels.assertNoErrors();
  });
});
