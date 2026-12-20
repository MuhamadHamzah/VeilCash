import { StrKey } from "@stellar/stellar-sdk";
import {
  SUPPORTED_CURRENCIES,
  isValidBn254Hex,
  type NoteMode,
  type SupportedCurrency,
} from "./note-link";

export interface ComplianceReceipt {
  version: 1;
  noteCommitment: string;
  nullifierHash: string;
  viewingTag: string;
  merkleRoot: string;
  amountUsdc: string;
  localCurrency: SupportedCurrency;
  localAmount: string;
  mode: NoteMode;
  recipient: string;
  depositTxHash: string;
  claimTxHash: string;
  escrowId: string | null;
  network: "testnet";
  contractId: string;
  issuedAt: string;
  proofVerified: true;
}

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const POSITIVE_DEC_RE = /^\d+(\.\d+)?$/;
const FORBIDDEN_KEYS_LOWER = new Set([
  "secret",
  "sender",
  "senderaddress",
  "secretkey",
  "mnemonic",
]);

function isDefinedNonEmpty(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === "string") return val.trim().length > 0;
  return true;
}

function findForbiddenKeys(
  value: unknown,
  currentPath: string = "",
  visited: WeakSet<object> = new WeakSet(),
): string[] {
  if (typeof value !== "object" || value === null) {
    return [];
  }
  if (visited.has(value)) {
    return [];
  }
  visited.add(value);

  const hits: string[] = [];
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      hits.push(...findForbiddenKeys(value[i], `${currentPath}[${i}]`, visited));
    }
    return hits;
  }

  const record = value as Record<string, unknown>;
  for (const [key, val] of Object.entries(record)) {
    const fieldPath = currentPath ? `${currentPath}.${key}` : key;
    if (FORBIDDEN_KEYS_LOWER.has(key.toLowerCase()) && isDefinedNonEmpty(val)) {
      hits.push(fieldPath);
    }
    if (typeof val === "object" && val !== null) {
      hits.push(...findForbiddenKeys(val, fieldPath, visited));
    }
  }
  return hits;
}

function isPositiveNumericValue(val: unknown): boolean {
  if (typeof val === "number") {
    return Number.isFinite(val) && val > 0;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    return POSITIVE_DEC_RE.test(trimmed) && Number.isFinite(Number(trimmed)) && Number(trimmed) > 0;
  }
  return false;
}

export function validateComplianceReceipt(receipt: unknown): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  if (typeof receipt !== "object" || receipt === null || Array.isArray(receipt)) {
    return { valid: false, errors: ["Receipt must be a non-null plain object"] };
  }

  const obj = receipt as Record<string, unknown>;

  for (const hitPath of findForbiddenKeys(obj)) {
    errors.push(`Forbidden field "${hitPath}" must not be present in ComplianceReceipt`);
  }

  if (obj.version !== 1) {
    errors.push(`version must be 1, got ${String(obj.version)}`);
  }

  for (const field of ["noteCommitment", "nullifierHash", "viewingTag", "merkleRoot"] as const) {
    const val = obj[field];
    if (typeof val !== "string" || !isValidBn254Hex(val)) {
      errors.push(`${field} must be 64 hex chars representing 0 < x < BN254_FR_MODULUS`);
    }
  }

  if (!isPositiveNumericValue(obj.amountUsdc)) {
    errors.push(`amountUsdc must be a positive numeric string or number, got ${String(obj.amountUsdc)}`);
  }

  if (!isPositiveNumericValue(obj.localAmount)) {
    errors.push(`localAmount must be a positive numeric string or number, got ${String(obj.localAmount)}`);
  }

  if (
    typeof obj.localCurrency !== "string" ||
    !SUPPORTED_CURRENCIES.includes(obj.localCurrency as SupportedCurrency)
  ) {
    errors.push(
      `localCurrency must be one of ${SUPPORTED_CURRENCIES.join(", ")}, got ${String(obj.localCurrency)}`,
    );
  }

  if (obj.mode !== "voucher" && obj.mode !== "drop") {
    errors.push(`mode must be "voucher" or "drop", got ${String(obj.mode)}`);
  }

  if (
    typeof obj.recipient !== "string" ||
    (!StrKey.isValidEd25519PublicKey(obj.recipient) && !StrKey.isValidContract(obj.recipient))
  ) {
    errors.push("recipient must be a valid Stellar G... public key or C... contract address");
  }

  const depositTxHash = obj.depositTxHash;
  const claimTxHash = obj.claimTxHash;

  if (typeof depositTxHash !== "string" || !HEX_64_RE.test(depositTxHash)) {
    errors.push("depositTxHash must be a 64-char hex hash");
  }
  if (typeof claimTxHash !== "string" || !HEX_64_RE.test(claimTxHash)) {
    errors.push("claimTxHash must be a 64-char hex hash");
  }
  if (
    typeof depositTxHash === "string" &&
    typeof claimTxHash === "string" &&
    HEX_64_RE.test(depositTxHash) &&
    HEX_64_RE.test(claimTxHash) &&
    depositTxHash.toLowerCase() === claimTxHash.toLowerCase()
  ) {
    errors.push("depositTxHash and claimTxHash must be distinct transactions");
  }

  const escrowId = obj.escrowId;
  if (
    escrowId !== null &&
    escrowId !== "" &&
    (typeof escrowId !== "string" || (!HEX_64_RE.test(escrowId) && !StrKey.isValidContract(escrowId)))
  ) {
    errors.push("escrowId must be null, empty string, 64-char hex, or a valid Stellar C... contract ID");
  }

  if (obj.network !== "testnet") {
    errors.push(`network must be "testnet", got ${String(obj.network)}`);
  }

  if (typeof obj.contractId !== "string" || !StrKey.isValidContract(obj.contractId)) {
    errors.push("contractId must be a valid Stellar C... contract ID");
  }

  if (
    typeof obj.issuedAt !== "string" ||
    obj.issuedAt.trim().length === 0 ||
    Number.isNaN(Date.parse(obj.issuedAt))
  ) {
    errors.push(`issuedAt must be a valid ISO-8601 timestamp, got ${String(obj.issuedAt)}`);
  }

  if (obj.proofVerified !== true) {
    errors.push(`proofVerified must be strictly true, got ${String(obj.proofVerified)}`);
  }

  return { valid: errors.length === 0, errors };
}

export function assertNoSenderLeak(receipt: ComplianceReceipt, senderAddress: string): void {
  const trimmedSender = typeof senderAddress === "string" ? senderAddress.trim() : "";
  if (trimmedSender.length === 0) {
    throw new Error("senderAddress must be a non-empty string");
  }

  const forbiddenHits = findForbiddenKeys(receipt);
  if (forbiddenHits.length > 0) {
    throw new Error(`Forbidden field "${forbiddenHits[0]}" leaked in ComplianceReceipt`);
  }

  const serialized = JSON.stringify(receipt);
  if (serialized.toLowerCase().includes(trimmedSender.toLowerCase())) {
    throw new Error("Sender address leaked in ComplianceReceipt");
  }
}
