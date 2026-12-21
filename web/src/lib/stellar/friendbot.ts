import { Address, Keypair, StrKey, scValToNative } from "@stellar/stellar-sdk";
import {
  STELLAR_FRIENDBOT_URL,
  STELLAR_TESTNET_HORIZON_URL,
  STELLAR_TESTNET_RPC_URL,
  TESTNET_USDC_ASSET_CODE,
  TESTNET_USDC_ASSET_ISSUER,
  TESTNET_USDC_SAC_ID,
} from "./constants";
import { createHorizonServer, createSorobanServer, simulateReadOnly } from "./rpc";

export interface FriendbotResult {
  publicKey: string;
  funded: boolean;
  alreadyFunded: boolean;
}

export async function accountExistsOnSoroban(
  publicKey: string,
  rpcUrl = STELLAR_TESTNET_RPC_URL,
): Promise<boolean> {
  if (!StrKey.isValidEd25519PublicKey(publicKey)) {
    return false;
  }
  try {
    const server = createSorobanServer(rpcUrl);
    await server.getAccount(publicKey);
    return true;
  } catch {
    return false;
  }
}

export async function accountExistsOnHorizon(
  publicKey: string,
  horizonUrl = STELLAR_TESTNET_HORIZON_URL,
): Promise<boolean> {
  try {
    const horizon = createHorizonServer(horizonUrl);
    await horizon.loadAccount(publicKey);
    return true;
  } catch {
    return false;
  }
}

export async function fundWithFriendbot(
  publicKey: string,
  friendbotUrl = STELLAR_FRIENDBOT_URL,
  rpcUrl = STELLAR_TESTNET_RPC_URL,
): Promise<FriendbotResult> {
  const effectiveRpcUrl =
    !rpcUrl || rpcUrl === STELLAR_TESTNET_HORIZON_URL || /horizon/i.test(rpcUrl)
      ? STELLAR_TESTNET_RPC_URL
      : rpcUrl;
  if (await accountExistsOnSoroban(publicKey, effectiveRpcUrl)) {
    return { publicKey, funded: true, alreadyFunded: true };
  }

  const url = `${friendbotUrl}?addr=${encodeURIComponent(publicKey)}`;
  const resp = await fetch(url);
  if (resp.ok) {
    return { publicKey, funded: true, alreadyFunded: false };
  }

  const text = await resp.text().catch(() => "");
  if (resp.status === 400 && text.includes("createAccountAlreadyExist")) {
    return { publicKey, funded: true, alreadyFunded: true };
  }

  throw new Error(`Friendbot funding failed for ${publicKey} (${resp.status}): ${text}`);
}

export async function createFundedTestnetKeypair(): Promise<Keypair> {
  const keypair = Keypair.random();
  await fundWithFriendbot(keypair.publicKey());
  return keypair;
}

export async function getXlmBalance(
  publicKey: string,
  horizonUrl = STELLAR_TESTNET_HORIZON_URL,
): Promise<string> {
  const horizon = createHorizonServer(horizonUrl);
  const account = await horizon.loadAccount(publicKey);
  const nativeBal = account.balances.find((b) => b.asset_type === "native");
  return nativeBal ? nativeBal.balance : "0";
}

export async function getUsdcSacBalanceStroops(
  address: string,
  tokenContractId = TESTNET_USDC_SAC_ID,
): Promise<bigint> {
  const retval = await simulateReadOnly(tokenContractId, "balance", [
    Address.fromString(address).toScVal(),
  ]);
  if (!retval) return 0n;
  const val = scValToNative(retval);
  return typeof val === "bigint" ? val : BigInt(val ?? 0);
}

export async function getUsdcHorizonBalance(
  publicKey: string,
  horizonUrl = STELLAR_TESTNET_HORIZON_URL,
): Promise<string> {
  const horizon = createHorizonServer(horizonUrl);
  const account = await horizon.loadAccount(publicKey);
  const usdc = account.balances.find(
    (b) =>
      (b.asset_type === "credit_alphanum4" || b.asset_type === "credit_alphanum12") &&
      b.asset_code === TESTNET_USDC_ASSET_CODE &&
      b.asset_issuer === TESTNET_USDC_ASSET_ISSUER,
  );
  return usdc ? usdc.balance : "0";
}
