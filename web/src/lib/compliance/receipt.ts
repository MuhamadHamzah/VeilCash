import { StrKey } from "@stellar/stellar-sdk";
import { computeEscrowTag } from "../escrow/trustless-work";
import { VEILCASH_VAULT_CONTRACT_ID } from "../stellar/constants";
import { pollTransaction } from "../stellar/rpc";
import type { VeilCashVaultClient } from "../stellar/vault";
import { BN254_FR_MODULUS, frToHex, hexToBytes32 } from "../zk/field";
import { SUPPORTED_CURRENCIES, type NoteMode, type SupportedCurrency } from "../zk/note-link";
import { computeCommitment, computeNullifier, computeViewingTag } from "../zk/prover";

export interface ComplianceReceipt {
  version: 1;
  noteCommitment: string;
  nullifierHash: string;
  viewingTag: string;
  merkleRoot: string;
  amountUsdc: string;
  amountStroops: string;
  totalClaims: number;
  claimIndex: number;
  localCurrency: SupportedCurrency;
  localAmount: string;
  mode: NoteMode;
  recipient: string;
  depositTxHash: string;
  claimTxHash: string;
  escrowId: string;
  network: "testnet";
  contractId: string;
  issuedAt: string;
  proofVerified: boolean;
}

export interface BuildComplianceReceiptInput {
  secret: bigint;
  noteCommitment: bigint;
  nullifierHash: bigint;
  merkleRoot: bigint;
  amountStroops: bigint;
  totalClaims: number;
  claimIndex: number;
  localCurrency: SupportedCurrency;
  localAmount: string;
  mode: NoteMode;
  recipient: string;
  depositTxHash: string;
  claimTxHash: string;
  escrowId?: string;
  contractId?: string;
  issuedAt?: string;
}

export interface ReceiptOfflineVerificationResult {
  valid: boolean;
  disclosureVerified: boolean;
  errors: string[];
}

export interface ReceiptOnChainVerificationResult {
  valid: boolean;
  offline: ReceiptOfflineVerificationResult;
  knownRoot: boolean;
  nullifierUsed: boolean;
  claimTxConfirmed: boolean;
  errors: string[];
}

export function formatStroopsAsUsdc(stroops: bigint): string {
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, "0");
  return `${whole.toString(10)}.${frac}`;
}

export async function buildComplianceReceipt(
  input: BuildComplianceReceiptInput,
): Promise<ComplianceReceipt> {
  const viewingTag = await computeViewingTag(input.secret);
  return {
    version: 1,
    noteCommitment: frToHex(input.noteCommitment),
    nullifierHash: frToHex(input.nullifierHash),
    viewingTag: frToHex(viewingTag),
    merkleRoot: frToHex(input.merkleRoot),
    amountUsdc: formatStroopsAsUsdc(input.amountStroops),
    amountStroops: input.amountStroops.toString(10),
    totalClaims: input.totalClaims,
    claimIndex: input.claimIndex,
    localCurrency: input.localCurrency,
    localAmount: input.localAmount,
    mode: input.mode,
    recipient: input.recipient,
    depositTxHash: input.depositTxHash,
    claimTxHash: input.claimTxHash,
    escrowId: input.escrowId ?? "",
    network: "testnet",
    contractId: input.contractId ?? VEILCASH_VAULT_CONTRACT_ID,
    issuedAt: input.issuedAt ?? new Date().toISOString(),
    proofVerified: true,
  };
}

function parseHexFrField(hex: string, label: string, errors: string[]): bigint | null {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    errors.push(`${label} must be a 64-character hex string.`);
    return null;
  }
  const value = BigInt(`0x${hex}`);
  if (value >= BN254_FR_MODULUS) {
    errors.push(`${label} exceeds BN254 Fr modulus.`);
    return null;
  }
  return value;
}

export async function verifyReceiptOffline(
  receipt: ComplianceReceipt,
  disclosure?: { secret?: bigint },
): Promise<ReceiptOfflineVerificationResult> {
  const errors: string[] = [];

  const leakedKey = findForbiddenSenderKey(receipt);
  if (leakedKey) {
    errors.push(`Privacy violation: receipt contains forbidden field "${leakedKey}".`);
  }

  if (receipt.version !== 1) {
    errors.push(`Unsupported receipt version: ${String(receipt.version)}`);
  }
  if (receipt.network !== "testnet") {
    errors.push(`Unsupported network: ${String(receipt.network)}`);
  }
  if (receipt.proofVerified !== true) {
    errors.push("Receipt proofVerified flag is false.");
  }

  const commitment = parseHexFrField(receipt.noteCommitment, "noteCommitment", errors);
  const nullifierHash = parseHexFrField(receipt.nullifierHash, "nullifierHash", errors);
  const viewingTag = parseHexFrField(receipt.viewingTag, "viewingTag", errors);
  parseHexFrField(receipt.merkleRoot, "merkleRoot", errors);

  if (
    !StrKey.isValidEd25519PublicKey(receipt.recipient) &&
    !StrKey.isValidContract(receipt.recipient)
  ) {
    errors.push("Invalid Stellar recipient address.");
  }

  const validAmountStroops =
    typeof receipt.amountStroops === "string" && /^[1-9]\d*$/.test(receipt.amountStroops);
  if (!validAmountStroops) {
    errors.push("amountStroops must be a positive integer.");
  } else {
    const expectedAmountUsdc = formatStroopsAsUsdc(BigInt(receipt.amountStroops));
    if (receipt.amountUsdc !== expectedAmountUsdc) {
      errors.push(
        `amountUsdc mismatch: expected "${expectedAmountUsdc}" for ${receipt.amountStroops} stroops, got "${String(receipt.amountUsdc)}".`,
      );
    }
  }
  if (!SUPPORTED_CURRENCIES.includes(receipt.localCurrency)) {
    errors.push(`Unsupported localCurrency: ${String(receipt.localCurrency)}`);
  }
  if (receipt.mode !== 0 && receipt.mode !== 1) {
    errors.push("mode must be 0 or 1.");
  } else if (receipt.mode === 0 && receipt.totalClaims !== 1) {
    errors.push("Mode 0 voucher receipt requires totalClaims === 1.");
  } else if (receipt.mode === 1 && receipt.totalClaims < 2) {
    errors.push("Mode 1 drop receipt requires totalClaims >= 2.");
  }

  if (
    !Number.isInteger(receipt.claimIndex) ||
    receipt.claimIndex < 0 ||
    receipt.claimIndex >= receipt.totalClaims
  ) {
    errors.push("claimIndex out of bounds for totalClaims.");
  }

  if (!receipt.claimTxHash) {
    errors.push("claimTxHash is missing.");
  }
  if (Number.isNaN(Date.parse(receipt.issuedAt))) {
    errors.push("issuedAt is not a valid ISO timestamp.");
  }

  let disclosureVerified = false;
  if (disclosure?.secret !== undefined) {
    if (disclosure.secret <= 0n || disclosure.secret >= BN254_FR_MODULUS) {
      errors.push("Disclosed secret is outside BN254 Fr.");
    } else if (
      viewingTag !== null &&
      nullifierHash !== null &&
      commitment !== null &&
      validAmountStroops
    ) {
      const expectedTag = await computeViewingTag(disclosure.secret);
      const expectedNullifier = await computeNullifier(disclosure.secret, receipt.claimIndex);
      const escrowTag = computeEscrowTag(receipt.escrowId);
      const expectedCommitment = await computeCommitment(
        disclosure.secret,
        BigInt(receipt.amountStroops),
        receipt.totalClaims,
        receipt.mode,
        escrowTag,
      );

      if (expectedTag !== viewingTag) {
        errors.push("Selective disclosure failed: viewingTag mismatch.");
      }
      if (expectedNullifier !== nullifierHash) {
        errors.push("Selective disclosure failed: nullifierHash mismatch.");
      }
      if (expectedCommitment !== commitment) {
        errors.push("Selective disclosure failed: noteCommitment mismatch.");
      }
      disclosureVerified =
        expectedTag === viewingTag &&
        expectedNullifier === nullifierHash &&
        expectedCommitment === commitment;
    }
  }

  return {
    valid: errors.length === 0,
    disclosureVerified,
    errors,
  };
}

export async function verifyReceiptOnChain(
  receipt: ComplianceReceipt,
  vaultClient: VeilCashVaultClient,
  disclosure?: { secret?: bigint },
): Promise<ReceiptOnChainVerificationResult> {
  const offline = await verifyReceiptOffline(receipt, disclosure);
  const errors = [...offline.errors];

  let knownRoot = false;
  let nullifierUsed = false;
  let claimTxConfirmed = false;

  if (offline.errors.length === 0) {
    try {
      knownRoot = await vaultClient.isKnownRoot(hexToBytes32(receipt.merkleRoot));
      if (!knownRoot) errors.push("merkleRoot is not in the on-chain root history.");
    } catch (err) {
      errors.push(`On-chain root lookup failed: ${(err as Error).message}`);
    }

    try {
      nullifierUsed = await vaultClient.isNullifierUsed(hexToBytes32(receipt.nullifierHash));
      if (!nullifierUsed) errors.push("nullifierHash is not marked spent on-chain.");
    } catch (err) {
      errors.push(`On-chain nullifier lookup failed: ${(err as Error).message}`);
    }

    try {
      const tx = await pollTransaction(receipt.claimTxHash, {
        rpcUrl: vaultClient.rpcUrl,
        timeoutMs: 5_000,
        pollIntervalMs: 500,
      });
      claimTxConfirmed = tx.status === "SUCCESS";
      if (!claimTxConfirmed) errors.push("claimTxHash did not succeed on Stellar Testnet.");
    } catch (err) {
      errors.push(`claimTxHash lookup failed: ${(err as Error).message}`);
    }
  }

  return {
    valid: errors.length === 0 && knownRoot && nullifierUsed && claimTxConfirmed,
    offline,
    knownRoot,
    nullifierUsed,
    claimTxConfirmed,
    errors,
  };
}

const FORBIDDEN_SENDER_KEYS = [
  "sender",
  "senderaddress",
  "sender_address",
  "from",
  "depositor",
  "payer",
  "origin",
  "source",
  "sourceaccount",
  "source_account",
  "secret",
  "secretkey",
  "secret_key",
  "mnemonic",
];

function findForbiddenSenderKey(
  obj: unknown,
  prefix = "",
  visited: WeakSet<object> = new WeakSet(),
): string | null {
  if (!obj || typeof obj !== "object") return null;
  if (visited.has(obj)) return null;
  visited.add(obj);
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const hit = findForbiddenSenderKey(obj[i], `${prefix}[${i}]`, visited);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const normalized = k.toLowerCase();
    if (FORBIDDEN_SENDER_KEYS.includes(normalized)) {
      return prefix ? `${prefix}.${k}` : k;
    }
    const nested = findForbiddenSenderKey(v, prefix ? `${prefix}.${k}` : k, visited);
    if (nested) return nested;
  }
  return null;
}

function parseUsdcDecimalToStroops(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0"));
}

/**
 * Normalizes an externally pasted receipt JSON (including string modes like "voucher"/"drop",
 * null escrowId, or display-only amountUsdc) into canonical ComplianceReceipt format while
 * strictly rejecting any leaked sender-identifying fields.
 */
export function normalizeExternalReceipt(raw: unknown): ComplianceReceipt {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Compliance receipt must be a JSON object.");
  }

  const leakedKey = findForbiddenSenderKey(raw);
  if (leakedKey) {
    throw new Error(
      `Privacy violation: receipt contains forbidden sender field "${leakedKey}".`,
    );
  }

  const rec = raw as Record<string, unknown>;

  let mode: NoteMode;
  if (rec.mode === 0 || rec.mode === "0" || rec.mode === "voucher") {
    mode = 0;
  } else if (rec.mode === 1 || rec.mode === "1" || rec.mode === "drop") {
    mode = 1;
  } else {
    throw new Error(`Invalid mode field: expected 0/"voucher" or 1/"drop".`);
  }

  const totalClaims =
    typeof rec.totalClaims === "number" && Number.isInteger(rec.totalClaims)
      ? rec.totalClaims
      : mode === 0
        ? 1
        : 2;
  const claimIndex =
    typeof rec.claimIndex === "number" && Number.isInteger(rec.claimIndex)
      ? rec.claimIndex
      : 0;

  let amountStroops = "";
  if (typeof rec.amountStroops === "string" && /^\d+$/.test(rec.amountStroops.trim())) {
    amountStroops = rec.amountStroops.trim();
  } else if (typeof rec.amountUsdc === "string") {
    const parsed = parseUsdcDecimalToStroops(rec.amountUsdc);
    if (parsed !== null && parsed > 0n) {
      amountStroops = parsed.toString(10);
    }
  }
  const amountUsdc = amountStroops
    ? formatStroopsAsUsdc(BigInt(amountStroops))
    : String(rec.amountUsdc ?? "");

  return {
    version: (rec.version ?? 1) as 1,
    noteCommitment: String(rec.noteCommitment ?? ""),
    nullifierHash: String(rec.nullifierHash ?? ""),
    viewingTag: String(rec.viewingTag ?? ""),
    merkleRoot: String(rec.merkleRoot ?? ""),
    amountUsdc,
    amountStroops,
    totalClaims,
    claimIndex,
    localCurrency: String(rec.localCurrency ?? "USD") as SupportedCurrency,
    localAmount: rec.localAmount === null || rec.localAmount === undefined ? "" : String(rec.localAmount),
    mode,
    recipient: String(rec.recipient ?? ""),
    depositTxHash:
      rec.depositTxHash === null || rec.depositTxHash === undefined
        ? ""
        : String(rec.depositTxHash),
    claimTxHash:
      rec.claimTxHash === null || rec.claimTxHash === undefined ? "" : String(rec.claimTxHash),
    escrowId: rec.escrowId === null || rec.escrowId === undefined ? "" : String(rec.escrowId),
    network: String(rec.network ?? "testnet") as "testnet",
    contractId: String(rec.contractId ?? VEILCASH_VAULT_CONTRACT_ID),
    issuedAt: String(rec.issuedAt ?? ""),
    proofVerified: rec.proofVerified === true,
  };
}
