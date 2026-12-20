import { Address, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  REFLECTOR_DECIMALS,
  REFLECTOR_MAINNET_FOREX_CONTRACT,
  REFLECTOR_TESTNET_CEX_DEX_CONTRACT,
  REFLECTOR_TESTNET_FOREX_CONTRACT,
  STELLAR_MAINNET_RPC_URL,
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
} from "../stellar/constants";
import { simulateReadOnly } from "../stellar/rpc";
import type { SupportedCurrency } from "../zk/note-link";

export const STELLAR_MAINNET_NETWORK_PASSPHRASE =
  "Public Global Stellar Network ; September 2015";

export interface Sep40PriceData {
  price: bigint;
  timestamp: number;
}

export interface OracleQuote {
  currency: SupportedCurrency;
  unitsPerUsd: number;
  usdPerUnit: number;
  rawPrice: string;
  decimals: number;
  timestamp: number;
  source: string;
  network: "testnet" | "mainnet" | "fallback";
  contractId: string;
  isFallback: boolean;
}

const STATIC_USD_PER_UNIT_FALLBACK: Record<SupportedCurrency, number> = {
  USD: 1.0,
  EUR: 1.08,
  TRY: 0.0285,
  IDR: 0.000062,
  CLP: 0.00102,
};

export function encodeAssetOther(symbol: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]);
}

export function encodeAssetStellar(contractId: string): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Stellar"),
    Address.fromString(contractId).toScVal(),
  ]);
}

export function decodeSep40PriceData(scVal: xdr.ScVal | undefined): Sep40PriceData | null {
  if (!scVal || scVal.switch().name === "scvVoid") {
    return null;
  }
  try {
    const native = scValToNative(scVal) as Record<string, unknown> | null | undefined;
    if (!native || typeof native !== "object") {
      return null;
    }
    const rawPrice = native.price;
    const rawTimestamp = native.timestamp;
    if (rawPrice === undefined || rawPrice === null) {
      return null;
    }
    let price: bigint;
    if (typeof rawPrice === "bigint") {
      price = rawPrice;
    } else if (typeof rawPrice === "number") {
      if (!Number.isSafeInteger(rawPrice)) {
        return null;
      }
      price = BigInt(rawPrice);
    } else if (typeof rawPrice === "string") {
      const trimmed = rawPrice.trim();
      if (!/^\d+$/.test(trimmed)) {
        return null;
      }
      price = BigInt(trimmed);
    } else {
      return null;
    }
    if (price <= 0n) {
      return null;
    }
    const timestamp =
      typeof rawTimestamp === "number" ? rawTimestamp : Number(rawTimestamp ?? 0);
    if (!Number.isFinite(timestamp)) {
      return null;
    }
    return { price, timestamp };
  } catch {
    return null;
  }
}

export function buildQuoteFromUsdPerUnit(params: {
  currency: SupportedCurrency;
  rawPrice: bigint;
  timestamp: number;
  decimals?: number;
  source: string;
  network: "testnet" | "mainnet" | "fallback";
  contractId: string;
  isFallback: boolean;
}): OracleQuote {
  const decimals = params.decimals ?? REFLECTOR_DECIMALS;
  const scale = 10 ** decimals;
  const usdPerUnit = Number(params.rawPrice) / scale;
  const unitsPerUsd = usdPerUnit > 0 ? 1 / usdPerUnit : 0;

  return {
    currency: params.currency,
    unitsPerUsd,
    usdPerUnit,
    rawPrice: params.rawPrice.toString(10),
    decimals,
    timestamp: params.timestamp,
    source: params.source,
    network: params.network,
    contractId: params.contractId,
    isFallback: params.isFallback,
  };
}

export async function querySep40LastPrice(params: {
  contractId: string;
  assetScVal: xdr.ScVal;
  rpcUrl: string;
  networkPassphrase: string;
}): Promise<Sep40PriceData | null> {
  try {
    const ret = await simulateReadOnly(
      params.contractId,
      "lastprice",
      [params.assetScVal],
      {
        rpcUrl: params.rpcUrl,
        networkPassphrase: params.networkPassphrase,
      },
    );
    return decodeSep40PriceData(ret);
  } catch {
    return null;
  }
}

function buildStaticFallback(currency: SupportedCurrency): OracleQuote {
  const usdPerUnit = STATIC_USD_PER_UNIT_FALLBACK[currency];
  const rawPrice = BigInt(Math.round(usdPerUnit * 10 ** REFLECTOR_DECIMALS));
  return buildQuoteFromUsdPerUnit({
    currency,
    rawPrice,
    timestamp: Math.floor(Date.now() / 1000),
    decimals: REFLECTOR_DECIMALS,
    source: "static-fx-reference",
    network: "fallback",
    contractId: REFLECTOR_TESTNET_FOREX_CONTRACT,
    isFallback: true,
  });
}

export interface FetchReflectorOptions {
  testnetRpcUrl?: string;
  mainnetRpcUrl?: string;
  allowMainnetFallback?: boolean;
}

export async function fetchReflectorQuote(
  currency: SupportedCurrency,
  options: FetchReflectorOptions = {},
): Promise<OracleQuote> {
  const testnetRpc = options.testnetRpcUrl ?? STELLAR_TESTNET_RPC_URL;
  const mainnetRpc = options.mainnetRpcUrl ?? STELLAR_MAINNET_RPC_URL;
  const allowMainnet = options.allowMainnetFallback ?? true;

  if (currency === "USD") {
    const usdcLive = await querySep40LastPrice({
      contractId: REFLECTOR_TESTNET_CEX_DEX_CONTRACT,
      assetScVal: encodeAssetOther("USDC"),
      rpcUrl: testnetRpc,
      networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
    });
    if (usdcLive) {
      return buildQuoteFromUsdPerUnit({
        currency: "USD",
        rawPrice: usdcLive.price,
        timestamp: usdcLive.timestamp,
        source: "reflector-testnet-cex-dex",
        network: "testnet",
        contractId: REFLECTOR_TESTNET_CEX_DEX_CONTRACT,
        isFallback: false,
      });
    }
    return buildStaticFallback("USD");
  }

  // 1. Always probe Testnet Forex Pulse first (EUR resolves natively; TRY/IDR/CLP return None cleanly)
  const testnetForex = await querySep40LastPrice({
    contractId: REFLECTOR_TESTNET_FOREX_CONTRACT,
    assetScVal: encodeAssetOther(currency),
    rpcUrl: testnetRpc,
    networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
  });
  if (testnetForex) {
    return buildQuoteFromUsdPerUnit({
      currency,
      rawPrice: testnetForex.price,
      timestamp: testnetForex.timestamp,
      source: "reflector-testnet-forex",
      network: "testnet",
      contractId: REFLECTOR_TESTNET_FOREX_CONTRACT,
      isFallback: false,
    });
  }

  // 2. For TRY, IDR, CLP (or EUR if Testnet had a transient miss), try Mainnet Forex Pulse (CORS *)
  if (allowMainnet) {
    const mainnetForex = await querySep40LastPrice({
      contractId: REFLECTOR_MAINNET_FOREX_CONTRACT,
      assetScVal: encodeAssetOther(currency),
      rpcUrl: mainnetRpc,
      networkPassphrase: STELLAR_MAINNET_NETWORK_PASSPHRASE,
    });
    if (mainnetForex) {
      return buildQuoteFromUsdPerUnit({
        currency,
        rawPrice: mainnetForex.price,
        timestamp: mainnetForex.timestamp,
        source: "reflector-mainnet-forex",
        network: "mainnet",
        contractId: REFLECTOR_MAINNET_FOREX_CONTRACT,
        isFallback: true,
      });
    }
  }

  return buildStaticFallback(currency);
}

export function formatLocalCurrencyValue(usdcAmount: number, quote: OracleQuote): string {
  const local = usdcAmount * quote.unitsPerUsd;
  const decimals = quote.currency === "IDR" || quote.currency === "CLP" ? 0 : 2;
  return local.toFixed(decimals);
}
