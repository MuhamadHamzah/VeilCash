import { describe, expect, it } from "vitest";
import { nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  REFLECTOR_DECIMALS,
  REFLECTOR_TESTNET_FOREX_CONTRACT,
  TESTNET_USDC_SAC_ID,
} from "../../stellar/constants";
import {
  buildQuoteFromUsdPerUnit,
  decodeSep40PriceData,
  encodeAssetOther,
  encodeAssetStellar,
  fetchReflectorQuote,
  formatLocalCurrencyValue,
} from "../oracle";

describe("reflector/oracle", () => {
  it("encodes SEP-40 Asset::Other and Asset::Stellar ScVals", () => {
    const other = encodeAssetOther("EUR");
    expect(other.switch().name).toBe("scvVec");
    expect(other.vec()?.length).toBe(2);
    expect(other.vec()?.[0].sym().toString()).toBe("Other");
    expect(other.vec()?.[1].sym().toString()).toBe("EUR");

    const stellar = encodeAssetStellar(TESTNET_USDC_SAC_ID);
    expect(stellar.switch().name).toBe("scvVec");
    expect(stellar.vec()?.[0].sym().toString()).toBe("Stellar");
    expect(stellar.vec()?.[1].switch().name).toBe("scvAddress");
  });

  it("decodes Option<PriceData> cleanly for None (scvVoid) and Some(PriceData)", () => {
    expect(decodeSep40PriceData(undefined)).toBeNull();
    expect(decodeSep40PriceData(xdr.ScVal.scvVoid())).toBeNull();

    const someVal = nativeToScVal({
      price: 108_000_000_000_000n,
      timestamp: 1734700000,
    });
    const decoded = decodeSep40PriceData(someVal);
    expect(decoded).toEqual({
      price: 108_000_000_000_000n,
      timestamp: 1734700000,
    });

    const malformedStringPrice = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("price"),
        val: xdr.ScVal.scvString("not-a-number"),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("timestamp"),
        val: xdr.ScVal.scvU64(xdr.Uint64.fromString("1734700000")),
      }),
    ]);
    expect(decodeSep40PriceData(malformedStringPrice)).toBeNull();
  });

  it("computes 14-decimal USD/local conversions and formatting", () => {
    const quote = buildQuoteFromUsdPerUnit({
      currency: "EUR",
      rawPrice: 108_000_000_000_000n,
      timestamp: 1734700000,
      decimals: REFLECTOR_DECIMALS,
      source: "reflector-testnet-forex",
      network: "testnet",
      contractId: REFLECTOR_TESTNET_FOREX_CONTRACT,
      isFallback: false,
    });

    expect(quote.usdPerUnit).toBeCloseTo(1.08, 6);
    expect(quote.unitsPerUsd).toBeCloseTo(1 / 1.08, 6);
    expect(formatLocalCurrencyValue(108, quote)).toBe("100.00");
  });

  it("gracefully falls back when RPC is unreachable and surfaces fallback metadata", async () => {
    const quote = await fetchReflectorQuote("TRY", {
      testnetRpcUrl: "http://127.0.0.1:9",
      mainnetRpcUrl: "http://127.0.0.1:9",
      allowMainnetFallback: false,
    });

    expect(quote.currency).toBe("TRY");
    expect(quote.isFallback).toBe(true);
    expect(quote.network).toBe("fallback");
    expect(quote.decimals).toBe(14);
    expect(quote.unitsPerUsd).toBeGreaterThan(10);

    const idrQuote = await fetchReflectorQuote("IDR", {
      testnetRpcUrl: "http://127.0.0.1:9",
      mainnetRpcUrl: "http://127.0.0.1:9",
      allowMainnetFallback: false,
    });
    expect(idrQuote.currency).toBe("IDR");
    expect(idrQuote.isFallback).toBe(true);
    expect(idrQuote.source).toBe("static-fx-reference");
    expect(idrQuote.unitsPerUsd).toBeGreaterThan(10000);
  });
});
