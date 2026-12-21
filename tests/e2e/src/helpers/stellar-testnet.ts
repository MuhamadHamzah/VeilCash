import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Horizon,
  Networks,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { getConfig } from "../config";

export interface RpcHealthResult {
  healthy: boolean;
  status: string;
  latestLedger: number;
  oldestLedger: number;
  ledgerRetentionWindow: number;
}

export interface ContractExistsResult {
  exists: boolean;
  contractId: string;
  executableType: "wasm" | "stellarAsset" | "externalRef" | null;
  wasmHash?: string;
  error?: string;
}

export interface ReflectorPriceResult {
  found: boolean;
  contractId: string;
  symbol: string;
  price: bigint | null;
  timestamp: bigint | null;
  decimals: number;
  normalizedPrice: number | null;
}

export interface FriendbotResult {
  funded: boolean;
  publicKey: string;
  alreadyFunded: boolean;
  status: number;
}

export interface SenderReceiverLinkResult {
  unlinked: boolean;
  reasons: string[];
  depositTxHash: string;
  claimTxHash: string;
  depositLedger: number;
  claimLedger: number;
}

const TX_HASH_RE = /^[0-9a-fA-F]{64}$/;
const DUMMY_SOURCE_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

function resolveRpcUrl(horizonOrRpcUrl?: string): string {
  if (!horizonOrRpcUrl || horizonOrRpcUrl.trim().length === 0) {
    return getConfig().rpcUrl;
  }
  const trimmed = horizonOrRpcUrl.trim();
  if (trimmed.toLowerCase().includes("horizon")) {
    return getConfig().rpcUrl;
  }
  return trimmed;
}

function isLocalHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" ||
        parsed.hostname === "localhost" ||
        parsed.hostname === "::1" ||
        parsed.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

function createRpcServer(rpcUrl: string): rpc.Server {
  return new rpc.Server(rpcUrl, isLocalHttpUrl(rpcUrl) ? { allowHttp: true } : undefined);
}

export async function checkRpcHealth(rpcUrl?: string): Promise<RpcHealthResult> {
  const targetUrl = rpcUrl?.trim() || getConfig().rpcUrl;
  const server = createRpcServer(targetUrl);
  const h = await server.getHealth();
  return {
    healthy: h.status === "healthy",
    status: h.status,
    latestLedger: h.latestLedger,
    oldestLedger: h.oldestLedger,
    ledgerRetentionWindow: h.ledgerRetentionWindow,
  };
}

function extractRpcErrorInfo(err: unknown): { code: unknown; message: string } {
  if (err instanceof Error) {
    const withCode = err as Error & { code?: unknown };
    return { code: withCode.code, message: err.message };
  }
  if (typeof err === "object" && err !== null) {
    const rec = err as { code?: unknown; message?: unknown };
    let message: string;
    if (typeof rec.message === "string") {
      message = rec.message;
    } else if (rec.message !== undefined) {
      message = String(rec.message);
    } else {
      try {
        message = JSON.stringify(err);
      } catch {
        message = String(err);
      }
    }
    return { code: rec.code, message };
  }
  return { code: undefined, message: String(err) };
}

export async function checkContractExists(
  contractId: string,
  horizonOrRpcUrl?: string,
): Promise<ContractExistsResult> {
  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid Stellar contract ID: ${contractId}`);
  }

  const targetRpc = resolveRpcUrl(horizonOrRpcUrl);
  const server = createRpcServer(targetRpc);

  try {
    const inst = await server.getContractInstance(contractId);
    const exec = inst.executable;
    if (exec.type === "contractExecutableWasm") {
      return {
        exists: true,
        contractId,
        executableType: "wasm",
        wasmHash: Buffer.from(exec.wasmHash.value).toString("hex"),
      };
    }
    if (exec.type === "contractExecutableStellarAsset") {
      return {
        exists: true,
        contractId,
        executableType: "stellarAsset",
      };
    }
    if (exec.type === "contractExecutableExternalRef") {
      return {
        exists: true,
        contractId,
        executableType: "externalRef",
      };
    }
    return {
      exists: true,
      contractId,
      executableType: null,
    };
  } catch (err) {
    const { code, message } = extractRpcErrorInfo(err);
    const lowerMsg = message.toLowerCase();
    if (
      code === 404 ||
      code === "404" ||
      lowerMsg.includes("could not obtain contract instance") ||
      lowerMsg.includes("not found") ||
      lowerMsg.includes("404")
    ) {
      return {
        exists: false,
        contractId,
        executableType: null,
        error: message,
      };
    }
    throw err instanceof Error ? err : new Error(message);
  }
}

export async function queryReflectorLastPrice(
  contractId: string,
  symbol: string,
  rpcUrl?: string,
): Promise<ReflectorPriceResult> {
  if (!StrKey.isValidContract(contractId)) {
    throw new Error(`Invalid Reflector contract ID: ${contractId}`);
  }
  if (!symbol || symbol.trim().length === 0) {
    throw new Error("Reflector asset symbol must be non-empty");
  }

  const trimmedSymbol = symbol.trim();
  const targetRpc = rpcUrl?.trim() || getConfig().rpcUrl;
  const server = createRpcServer(targetRpc);

  const assetScVal = StrKey.isValidContract(trimmedSymbol)
    ? xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("Stellar"),
        Address.fromString(trimmedSymbol).toScVal(),
      ])
    : xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("Other"),
        xdr.ScVal.scvSymbol(trimmedSymbol),
      ]);

  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(new Account(DUMMY_SOURCE_ACCOUNT, "0"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(contract.call("lastprice", assetScVal))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Reflector simulation error for ${trimmedSymbol}: ${sim.error}`);
  }

  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result || sim.result.retval.type === "scvVoid") {
    return {
      found: false,
      contractId,
      symbol: trimmedSymbol,
      price: null,
      timestamp: null,
      decimals: 14,
      normalizedPrice: null,
    };
  }

  const native = scValToNative(sim.result.retval) as {
    price?: bigint | number | string;
    timestamp?: bigint | number | string;
  } | null;

  if (!native || native.price === undefined || native.timestamp === undefined) {
    return {
      found: false,
      contractId,
      symbol: trimmedSymbol,
      price: null,
      timestamp: null,
      decimals: 14,
      normalizedPrice: null,
    };
  }

  let decimals = 14;
  try {
    const decRes = await server.queryContract<number>(
      contractId,
      "decimals",
      null,
      Networks.TESTNET,
    );
    if (typeof decRes.result === "number" && Number.isInteger(decRes.result)) {
      decimals = decRes.result;
    }
  } catch {
    decimals = 14;
  }

  const price = BigInt(native.price);
  const timestamp = BigInt(native.timestamp);
  const normalizedPrice = Number(price) / 10 ** decimals;

  return {
    found: true,
    contractId,
    symbol: trimmedSymbol,
    price,
    timestamp,
    decimals,
    normalizedPrice,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class NonRetryableFriendbotError extends Error {}

export async function fundTestnetAccount(
  publicKey: string,
  friendbotUrl?: string,
): Promise<FriendbotResult> {
  if (!StrKey.isValidEd25519PublicKey(publicKey)) {
    throw new Error(`Invalid Stellar Ed25519 public key: ${publicKey}`);
  }

  const baseUrl = (friendbotUrl?.trim() || getConfig().friendbotUrl).replace(/\/+$/, "");
  const requestUrl = `${baseUrl}/?addr=${encodeURIComponent(publicKey)}`;
  const backoffs = [500, 1500, 3000];

  let lastError: unknown;
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    try {
      const res = await fetch(requestUrl, { method: "GET" });
      if (res.ok) {
        return {
          funded: true,
          publicKey,
          alreadyFunded: false,
          status: res.status,
        };
      }

      const bodyText = await res.text();
      if (res.status === 400 && bodyText.includes("createAccountAlreadyExist")) {
        return {
          funded: true,
          publicKey,
          alreadyFunded: true,
          status: res.status,
        };
      }

      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new NonRetryableFriendbotError(
          `Friendbot failed (${res.status}): ${bodyText.slice(0, 300)}`,
        );
      }

      if ((res.status === 429 || res.status >= 500) && attempt < backoffs.length) {
        await sleep(backoffs[attempt]);
        continue;
      }

      throw new Error(`Friendbot failed (${res.status}): ${bodyText.slice(0, 300)}`);
    } catch (err) {
      if (err instanceof NonRetryableFriendbotError) {
        throw err;
      }
      lastError = err;
      if (attempt < backoffs.length) {
        await sleep(backoffs[attempt]);
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function verifyNoSenderReceiverLink(
  horizonUrl: string,
  depositTxHash: string,
  claimTxHash: string,
  sender: string,
  receiver: string,
): Promise<SenderReceiverLinkResult> {
  if (!TX_HASH_RE.test(depositTxHash)) {
    throw new Error(`Invalid depositTxHash: ${depositTxHash}`);
  }
  if (!TX_HASH_RE.test(claimTxHash)) {
    throw new Error(`Invalid claimTxHash: ${claimTxHash}`);
  }
  if (depositTxHash.toLowerCase() === claimTxHash.toLowerCase()) {
    throw new Error("depositTxHash and claimTxHash must be distinct transactions");
  }
  if (!sender || !receiver) {
    throw new Error("sender and receiver addresses must be non-empty");
  }
  if (sender.trim().toLowerCase() === receiver.trim().toLowerCase()) {
    throw new Error("sender and receiver must be distinct addresses for unlinkability check");
  }

  const resolvedHorizon = horizonUrl?.trim() || getConfig().horizonUrl;
  const horizon = new Horizon.Server(
    resolvedHorizon,
    isLocalHttpUrl(resolvedHorizon) ? { allowHttp: true } : undefined,
  );

  const [depositTx, claimTx, depositOps, claimOps, depositEffects, claimEffects] = await Promise.all([
    horizon.transactions().transaction(depositTxHash).call(),
    horizon.transactions().transaction(claimTxHash).call(),
    horizon.operations().forTransaction(depositTxHash).limit(200).call(),
    horizon.operations().forTransaction(claimTxHash).limit(200).call(),
    horizon.effects().forTransaction(depositTxHash).limit(200).call(),
    horizon.effects().forTransaction(claimTxHash).limit(200).call(),
  ]);

  const reasons: string[] = [];

  if (!depositTx.successful) {
    reasons.push(`Deposit transaction ${depositTxHash} was not successful`);
  }
  if (!claimTx.successful) {
    reasons.push(`Claim transaction ${claimTxHash} was not successful`);
  }

  const depositSerialized = JSON.stringify({
    tx: depositTx,
    ops: depositOps.records,
    effects: depositEffects.records,
  }).toLowerCase();

  if (depositSerialized.includes(receiver.trim().toLowerCase())) {
    reasons.push(`Receiver address ${receiver} appeared in deposit transaction ${depositTxHash}`);
  }

  const claimSerialized = JSON.stringify({
    tx: claimTx,
    ops: claimOps.records,
    effects: claimEffects.records,
  }).toLowerCase();

  if (claimSerialized.includes(sender.trim().toLowerCase())) {
    reasons.push(`Sender address ${sender} appeared in claim transaction ${claimTxHash}`);
  }

  for (const op of claimOps.records) {
    const rec = op as unknown as {
      asset_balance_changes?: Array<{ from?: string; to?: string }>;
    };
    if (Array.isArray(rec.asset_balance_changes)) {
      for (const change of rec.asset_balance_changes) {
        if (change.from && change.from.toLowerCase() === sender.trim().toLowerCase()) {
          reasons.push(
            `Claim transaction ${claimTxHash} contains a balance transfer directly from sender ${sender}`,
          );
        }
      }
    }
  }

  return {
    unlinked: reasons.length === 0,
    reasons,
    depositTxHash,
    claimTxHash,
    depositLedger: Number(depositTx.ledger_attr),
    claimLedger: Number(claimTx.ledger_attr),
  };
}
