"use client";

import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { stroopsToUsdc } from "./notes";
import {
  STELLAR_TESTNET_HORIZON_URL,
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  TESTNET_USDC_ASSET_CODE,
  TESTNET_USDC_ASSET_ISSUER,
} from "./stellar/constants";
import {
  accountExistsOnSoroban,
  fundWithFriendbot,
  getUsdcHorizonBalance,
  getUsdcSacBalanceStroops,
  getXlmBalance,
} from "./stellar/friendbot";
import type { VaultSigner } from "./stellar/vault";

/**
 * Seedless Testnet session wallet.
 *
 * The user never sees or handles a seed phrase: a fresh ed25519 key is generated in the
 * browser, kept in localStorage for this origin only, and funded through Friendbot.
 * It is used as (a) the sender wallet for deposits and (b) the fee-paying submitter for
 * claims, so the receiving address never has to sign anything.
 */

const STORAGE_PREFIX = "veilcash:session:";
const USDC = new Asset(TESTNET_USDC_ASSET_CODE, TESTNET_USDC_ASSET_ISSUER);

export type SessionRole = "sender" | "receiver" | "relayer";

export interface SessionWallet extends VaultSigner {
  role: SessionRole;
  keypair: Keypair;
}

function horizon() {
  return new Horizon.Server(STELLAR_TESTNET_HORIZON_URL);
}

export function loadSession(role: SessionRole): SessionWallet {
  const key = `${STORAGE_PREFIX}${role}`;
  let kp: Keypair | null = null;
  if (typeof window !== "undefined") {
    const saved = window.localStorage.getItem(key);
    if (saved) {
      try {
        kp = Keypair.fromSecret(saved);
      } catch {
        window.localStorage.removeItem(key);
      }
    }
    if (!kp) {
      kp = Keypair.random();
      window.localStorage.setItem(key, kp.secret());
    }
  } else {
    kp = Keypair.random();
  }
  const keypair = kp;
  return {
    role,
    keypair,
    address: keypair.publicKey(),
    async signXdr(unsignedXdr: string) {
      const tx = TransactionBuilder.fromXDR(unsignedXdr, STELLAR_TESTNET_NETWORK_PASSPHRASE);
      tx.sign(keypair);
      return tx.toXDR();
    },
  };
}

export function resetSession(role: SessionRole): SessionWallet {
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${role}`);
  }
  return loadSession(role);
}

export async function ensureFunded(wallet: SessionWallet): Promise<void> {
  await fundWithFriendbot(wallet.address);
}

export async function hasUsdcTrustline(address: string): Promise<boolean> {
  if (StrKey.isValidContract(address)) {
    return true;
  }
  if (!StrKey.isValidEd25519PublicKey(address)) {
    return false;
  }
  try {
    if (!(await accountExistsOnSoroban(address))) {
      return false;
    }
    const acc = await horizon().loadAccount(address);
    return acc.balances.some(
      (b) =>
        b.asset_type === "credit_alphanum4" &&
        b.asset_code === TESTNET_USDC_ASSET_CODE &&
        b.asset_issuer === TESTNET_USDC_ASSET_ISSUER,
    );
  } catch {
    return false;
  }
}

export async function ensureUsdcTrustline(wallet: SessionWallet): Promise<string | null> {
  await ensureFunded(wallet);
  if (await hasUsdcTrustline(wallet.address)) return null;
  const account = await horizon().loadAccount(wallet.address);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset: USDC }))
    .setTimeout(60)
    .build();
  tx.sign(wallet.keypair);
  const res = await horizon().submitTransaction(tx);
  return res.hash;
}

/**
 * Buys Testnet USDC with Friendbot XLM through the Stellar DEX (strict-receive path payment).
 */
export async function acquireTestUsdc(wallet: SessionWallet, amountUsdc: string): Promise<string> {
  await ensureUsdcTrustline(wallet);
  const url =
    `${STELLAR_TESTNET_HORIZON_URL}/paths/strict-receive?` +
    `destination_asset_type=credit_alphanum4&destination_asset_code=${TESTNET_USDC_ASSET_CODE}` +
    `&destination_asset_issuer=${TESTNET_USDC_ASSET_ISSUER}&destination_amount=${amountUsdc}` +
    `&source_assets=native`;
  const resp = await fetch(url);
  const json = (await resp.json()) as {
    _embedded?: {
      records?: Array<{
        source_amount: string;
        path: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string }>;
      }>;
    };
  };
  const best = json._embedded?.records?.[0];
  if (!best) throw new Error("No DEX path from XLM to Testnet USDC right now. Try a smaller amount.");
  const sendMax = (Number(best.source_amount) * 1.15).toFixed(7);
  const path = best.path.map((p) =>
    p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code!, p.asset_issuer!),
  );
  const account = await horizon().loadAccount(wallet.address);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax,
        destination: wallet.address,
        destAsset: USDC,
        destAmount: amountUsdc,
        path,
      }),
    )
    .setTimeout(60)
    .build();
  tx.sign(wallet.keypair);
  const res = await horizon().submitTransaction(tx);
  return res.hash;
}

export interface WalletBalances {
  xlm: string;
  usdc: string;
  exists: boolean;
}

export async function getBalances(address: string): Promise<WalletBalances> {
  if (StrKey.isValidContract(address)) {
    try {
      const stroops = await getUsdcSacBalanceStroops(address);
      return { xlm: "0", usdc: stroopsToUsdc(stroops, 7), exists: true };
    } catch {
      return { xlm: "0", usdc: "0", exists: false };
    }
  }
  if (!StrKey.isValidEd25519PublicKey(address)) {
    return { xlm: "0", usdc: "0", exists: false };
  }
  try {
    if (!(await accountExistsOnSoroban(address))) {
      return { xlm: "0", usdc: "0", exists: false };
    }
    const [xlm, usdc] = await Promise.all([getXlmBalance(address), getUsdcHorizonBalance(address)]);
    return { xlm, usdc, exists: true };
  } catch {
    return { xlm: "0", usdc: "0", exists: false };
  }
}

export function shortAddress(addr: string, head = 4, tail = 4): string {
  if (!addr) return "";
  return addr.length <= head + tail + 1 ? addr : `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}
