import { APP_BASE_URL } from "../stellar/constants";

export const BN254_FR_MODULUS =
  0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
export const MAX_NOTE_LEAVES = 65536;
export const MAX_TOTAL_CLAIMS = 100;
export const MAX_MEMO_LENGTH = 280;

export const SUPPORTED_CURRENCIES = ["USD", "EUR", "TRY", "IDR", "CLP"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];
export type NoteMode = 0 | 1;

export type NoteLinkErrorCode =
  | "MISSING_FRAGMENT"
  | "MALFORMED_URL"
  | "INVALID_VERSION"
  | "INVALID_SECRET"
  | "INVALID_COMMITMENT"
  | "INVALID_LEAF_INDEX"
  | "INVALID_AMOUNT"
  | "INVALID_TOTAL_CLAIMS"
  | "INVALID_MODE"
  | "INVALID_CURRENCY"
  | "INVALID_LOCAL_VALUE"
  | "INVALID_ESCROW"
  | "INVALID_MEMO";

export class NoteLinkError extends Error {
  readonly code: NoteLinkErrorCode;

  constructor(code: NoteLinkErrorCode, message: string) {
    super(message);
    this.name = "NoteLinkError";
    this.code = code;
  }
}

export interface NotePayload {
  version?: 1;
  secret: bigint;
  commitment: bigint;
  leafIndex: number;
  amountPerClaimStroops: bigint;
  totalClaims: number;
  mode: NoteMode;
  currency: SupportedCurrency;
  localAmount?: string;
  escrowId?: string;
  memo?: string;
}

export interface DecodedNotePayload {
  version: 1;
  secret: bigint;
  commitment: bigint;
  leafIndex: number;
  amountPerClaimStroops: bigint;
  totalClaims: number;
  mode: NoteMode;
  currency: SupportedCurrency;
  localAmount: string;
  escrowId: string;
  memo: string;
}

function hasAsciiControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function validateBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed || hasAsciiControlChars(trimmed)) {
    throw new NoteLinkError(
      "MALFORMED_URL",
      "Base URL must be a non-empty https://, http://, or relative / path.",
    );
  }
  const cleanBase = trimmed.split("#")[0].split("?")[0];
  if (cleanBase.startsWith("/")) {
    if (cleanBase.startsWith("//")) {
      throw new NoteLinkError(
        "MALFORMED_URL",
        "Base URL must not be a protocol-relative // path.",
      );
    }
    return cleanBase;
  }
  if (/^https?:\/\//i.test(cleanBase)) {
    try {
      const parsed = new URL(cleanBase);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return cleanBase;
      }
    } catch {
      // fall through to throw below
    }
  }
  throw new NoteLinkError(
    "MALFORMED_URL",
    "Base URL must use https://, http://, or a relative / path.",
  );
}

function to64Hex(value: bigint): string {
  return value.toString(16).padStart(64, "0");
}

function parseHexFr(raw: string | null, kind: "secret" | "commitment"): bigint {
  const code: NoteLinkErrorCode = kind === "secret" ? "INVALID_SECRET" : "INVALID_COMMITMENT";
  if (!raw || !/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new NoteLinkError(code, `Invalid ${kind}: expected 64 hex characters.`);
  }
  const parsed = BigInt(`0x${raw}`);
  if (parsed >= BN254_FR_MODULUS) {
    throw new NoteLinkError(code, `Invalid ${kind}: exceeds BN254 Fr modulus.`);
  }
  if (kind === "secret" && parsed <= 0n) {
    throw new NoteLinkError(code, "Invalid secret: must be strictly positive.");
  }
  return parsed;
}

function validatePayload(payload: NotePayload): DecodedNotePayload {
  if (payload.version !== undefined && payload.version !== 1) {
    throw new NoteLinkError("INVALID_VERSION", `Unsupported note version: ${payload.version}`);
  }
  if (payload.secret <= 0n || payload.secret >= BN254_FR_MODULUS) {
    throw new NoteLinkError("INVALID_SECRET", "Secret must be in (0, BN254_FR_MODULUS).");
  }
  if (payload.commitment < 0n || payload.commitment >= BN254_FR_MODULUS) {
    throw new NoteLinkError("INVALID_COMMITMENT", "Commitment must be in [0, BN254_FR_MODULUS).");
  }
  if (
    !Number.isInteger(payload.leafIndex) ||
    payload.leafIndex < 0 ||
    payload.leafIndex >= MAX_NOTE_LEAVES
  ) {
    throw new NoteLinkError(
      "INVALID_LEAF_INDEX",
      `Leaf index must be an integer in [0, ${MAX_NOTE_LEAVES - 1}].`,
    );
  }
  if (payload.amountPerClaimStroops <= 0n || payload.amountPerClaimStroops >= 1n << 64n) {
    throw new NoteLinkError(
      "INVALID_AMOUNT",
      "Amount per claim must be a positive 64-bit integer in stroops.",
    );
  }
  if (
    !Number.isInteger(payload.totalClaims) ||
    payload.totalClaims < 1 ||
    payload.totalClaims > MAX_TOTAL_CLAIMS
  ) {
    throw new NoteLinkError(
      "INVALID_TOTAL_CLAIMS",
      `totalClaims must be an integer in [1, ${MAX_TOTAL_CLAIMS}].`,
    );
  }
  if (payload.mode !== 0 && payload.mode !== 1) {
    throw new NoteLinkError("INVALID_MODE", "Mode must be 0 (voucher) or 1 (drop).");
  }
  if (payload.mode === 0 && payload.totalClaims !== 1) {
    throw new NoteLinkError("INVALID_MODE", "Mode 0 (1-on-1 voucher) requires totalClaims === 1.");
  }
  if (payload.mode === 1 && payload.totalClaims < 2) {
    throw new NoteLinkError("INVALID_MODE", "Mode 1 (multi-claim drop) requires totalClaims >= 2.");
  }
  if (!SUPPORTED_CURRENCIES.includes(payload.currency)) {
    throw new NoteLinkError("INVALID_CURRENCY", `Unsupported currency: ${String(payload.currency)}`);
  }

  const localAmount = (payload.localAmount ?? "").trim();
  if (localAmount !== "" && !/^\d+(\.\d+)?$/.test(localAmount)) {
    throw new NoteLinkError("INVALID_LOCAL_VALUE", "Local value must be a non-negative decimal.");
  }

  const escrowId = (payload.escrowId ?? "").trim();
  if (escrowId !== "" && !/^[A-Za-z0-9_-]{1,128}$/.test(escrowId)) {
    throw new NoteLinkError(
      "INVALID_ESCROW",
      "Escrow identifier must be alphanumeric/hyphen/underscore up to 128 characters.",
    );
  }

  const memo = payload.memo ?? "";
  if (memo.length > MAX_MEMO_LENGTH) {
    throw new NoteLinkError("INVALID_MEMO", `Memo exceeds ${MAX_MEMO_LENGTH} characters.`);
  }
  if (hasAsciiControlChars(memo)) {
    throw new NoteLinkError("INVALID_MEMO", "Memo must not contain ASCII control characters.");
  }

  return {
    version: 1,
    secret: payload.secret,
    commitment: payload.commitment,
    leafIndex: payload.leafIndex,
    amountPerClaimStroops: payload.amountPerClaimStroops,
    totalClaims: payload.totalClaims,
    mode: payload.mode,
    currency: payload.currency,
    localAmount,
    escrowId,
    memo,
  };
}

export function encodeNoteLink(
  payload: NotePayload,
  baseUrl = `${APP_BASE_URL.replace(/\/+$/, "")}/claim/`,
): string {
  const valid = validatePayload(payload);
  const params = new URLSearchParams();
  params.set("v", "1");
  params.set("s", to64Hex(valid.secret));
  params.set("c", to64Hex(valid.commitment));
  params.set("i", String(valid.leafIndex));
  params.set("a", valid.amountPerClaimStroops.toString(10));
  params.set("n", String(valid.totalClaims));
  params.set("m", String(valid.mode));
  params.set("cur", valid.currency);
  params.set("val", valid.localAmount);
  params.set("esc", valid.escrowId);
  params.set("memo", valid.memo);

  const cleanBase = validateBaseUrl(baseUrl);
  return `${cleanBase}#${params.toString()}`;
}

function decodeBase64UrlUtf8(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Za-z0-9_-]+={0,2}$/.test(trimmed)) {
    throw new NoteLinkError("MALFORMED_URL", "Malformed #note= base64url encoding.");
  }
  if (trimmed.includes("=") && trimmed.length % 4 !== 0) {
    throw new NoteLinkError("MALFORMED_URL", "Malformed #note= base64url padding.");
  }
  const base64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (base64.length % 4)) % 4;
  if (padLen === 3) {
    throw new NoteLinkError("MALFORMED_URL", "Malformed #note= base64url length.");
  }
  const padded = base64 + "=".repeat(padLen);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new NoteLinkError("MALFORMED_URL", "Malformed #note= base64url payload.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new NoteLinkError("MALFORMED_URL", "Malformed UTF-8 inside #note= payload.");
  }
}

function decodeNoteCompatibilityFragment(
  rawNoteValue: string,
): URLSearchParams | Record<string, unknown> {
  if (!rawNoteValue.trim()) {
    throw new NoteLinkError("MISSING_FRAGMENT", "Empty #note= fragment.");
  }
  if (rawNoteValue.includes("v=") && rawNoteValue.includes("&")) {
    return new URLSearchParams(rawNoteValue);
  }

  let decoded = rawNoteValue;
  try {
    decoded = decodeURIComponent(rawNoteValue);
  } catch {
    decoded = rawNoteValue;
  }

  if (decoded.includes("v=") && decoded.includes("&")) {
    return new URLSearchParams(decoded);
  }

  const utf8 = decodeBase64UrlUtf8(decoded);
  if (utf8.trim().startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(utf8);
    } catch {
      throw new NoteLinkError("MALFORMED_URL", "Malformed JSON inside #note= fragment.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new NoteLinkError("MALFORMED_URL", "Malformed JSON object inside #note= fragment.");
    }
    return parsed as Record<string, unknown>;
  }

  if (utf8.includes("=")) {
    return new URLSearchParams(utf8);
  }

  throw new NoteLinkError("MALFORMED_URL", "Unrecognized #note= fragment payload.");
}

function decodeFromParams(params: URLSearchParams): DecodedNotePayload {
  const versionRaw = params.get("v");
  if (versionRaw !== "1") {
    throw new NoteLinkError("INVALID_VERSION", `Unsupported or missing version: ${versionRaw}`);
  }

  const secret = parseHexFr(params.get("s"), "secret");
  const commitment = parseHexFr(params.get("c"), "commitment");

  const indexRaw = params.get("i");
  if (!indexRaw || !/^\d+$/.test(indexRaw)) {
    throw new NoteLinkError("INVALID_LEAF_INDEX", "Invalid leaf index.");
  }
  const leafIndex = Number(indexRaw);
  if (!Number.isSafeInteger(leafIndex) || leafIndex < 0 || leafIndex >= MAX_NOTE_LEAVES) {
    throw new NoteLinkError("INVALID_LEAF_INDEX", "Leaf index out of range.");
  }

  const amountRaw = params.get("a");
  if (!amountRaw || !/^[1-9]\d*$/.test(amountRaw)) {
    throw new NoteLinkError("INVALID_AMOUNT", "Invalid amount in stroops.");
  }
  const amountPerClaimStroops = BigInt(amountRaw);
  if (amountPerClaimStroops <= 0n || amountPerClaimStroops >= 1n << 64n) {
    throw new NoteLinkError("INVALID_AMOUNT", "Amount out of 64-bit positive range.");
  }

  const claimsRaw = params.get("n");
  if (!claimsRaw || !/^\d+$/.test(claimsRaw)) {
    throw new NoteLinkError("INVALID_TOTAL_CLAIMS", "Invalid totalClaims.");
  }
  const totalClaims = Number(claimsRaw);
  if (!Number.isSafeInteger(totalClaims) || totalClaims < 1 || totalClaims > MAX_TOTAL_CLAIMS) {
    throw new NoteLinkError("INVALID_TOTAL_CLAIMS", "totalClaims out of range [1, 100].");
  }

  const modeRaw = params.get("m");
  let mode: NoteMode;
  if (modeRaw === "0" || modeRaw === "voucher") {
    mode = 0;
  } else if (modeRaw === "1" || modeRaw === "drop") {
    mode = 1;
  } else {
    throw new NoteLinkError("INVALID_MODE", "Mode must be 0, 1, voucher, or drop.");
  }

  const currencyRaw = params.get("cur") as SupportedCurrency | null;
  if (!currencyRaw || !SUPPORTED_CURRENCIES.includes(currencyRaw)) {
    throw new NoteLinkError("INVALID_CURRENCY", `Unsupported currency: ${String(currencyRaw)}`);
  }

  const localAmount = params.get("val") ?? "";
  const escrowId = params.get("esc") ?? "";
  const memo = params.get("memo") ?? "";

  return validatePayload({
    version: 1,
    secret,
    commitment,
    leafIndex,
    amountPerClaimStroops,
    totalClaims,
    mode,
    currency: currencyRaw,
    localAmount,
    escrowId,
    memo,
  });
}

function decodeFromObject(obj: Record<string, unknown>): DecodedNotePayload {
  const rawVersion = obj.version ?? obj.v;
  if (rawVersion !== 1 && rawVersion !== "1") {
    throw new NoteLinkError("INVALID_VERSION", `Unsupported or missing version: ${String(rawVersion)}`);
  }

  const rawSecret = obj.secret ?? obj.s;
  const secret = parseHexFr(typeof rawSecret === "string" ? rawSecret.trim() : null, "secret");

  const rawCommitment = obj.commitment ?? obj.c;
  const commitment = parseHexFr(
    typeof rawCommitment === "string" ? rawCommitment.trim() : null,
    "commitment",
  );

  const rawLeafIndex = obj.leafIndex ?? obj.i;
  let leafIndex: number;
  if (typeof rawLeafIndex === "number") {
    leafIndex = rawLeafIndex;
  } else if (typeof rawLeafIndex === "string" && /^\d+$/.test(rawLeafIndex.trim())) {
    leafIndex = Number(rawLeafIndex.trim());
  } else {
    throw new NoteLinkError("INVALID_LEAF_INDEX", "Invalid leaf index.");
  }
  if (!Number.isSafeInteger(leafIndex) || leafIndex < 0 || leafIndex >= MAX_NOTE_LEAVES) {
    throw new NoteLinkError("INVALID_LEAF_INDEX", "Leaf index out of range.");
  }

  const rawAmount = obj.amountPerClaimStroops ?? obj.amountStroops ?? obj.a;
  let amountStr: string;
  if (typeof rawAmount === "number" && Number.isSafeInteger(rawAmount) && rawAmount > 0) {
    amountStr = String(rawAmount);
  } else if (typeof rawAmount === "string" && /^[1-9]\d*$/.test(rawAmount.trim())) {
    amountStr = rawAmount.trim();
  } else {
    throw new NoteLinkError("INVALID_AMOUNT", "Invalid amount in stroops.");
  }
  const amountPerClaimStroops = BigInt(amountStr);
  if (amountPerClaimStroops <= 0n || amountPerClaimStroops >= 1n << 64n) {
    throw new NoteLinkError("INVALID_AMOUNT", "Amount out of 64-bit positive range.");
  }

  const rawClaims = obj.totalClaims ?? obj.n;
  let totalClaims: number;
  if (typeof rawClaims === "number") {
    totalClaims = rawClaims;
  } else if (typeof rawClaims === "string" && /^\d+$/.test(rawClaims.trim())) {
    totalClaims = Number(rawClaims.trim());
  } else {
    throw new NoteLinkError("INVALID_TOTAL_CLAIMS", "Invalid totalClaims.");
  }
  if (!Number.isSafeInteger(totalClaims) || totalClaims < 1 || totalClaims > MAX_TOTAL_CLAIMS) {
    throw new NoteLinkError("INVALID_TOTAL_CLAIMS", "totalClaims out of range [1, 100].");
  }

  const rawMode = obj.mode ?? obj.m;
  let mode: NoteMode;
  if (rawMode === 0 || rawMode === "0" || rawMode === "voucher") {
    mode = 0;
  } else if (rawMode === 1 || rawMode === "1" || rawMode === "drop") {
    mode = 1;
  } else {
    throw new NoteLinkError("INVALID_MODE", "Mode must be 0, 1, voucher, or drop.");
  }

  const rawCurrency = obj.currency ?? obj.cur;
  if (
    typeof rawCurrency !== "string" ||
    !SUPPORTED_CURRENCIES.includes(rawCurrency as SupportedCurrency)
  ) {
    throw new NoteLinkError("INVALID_CURRENCY", `Unsupported currency: ${String(rawCurrency)}`);
  }

  const rawLocal = obj.localAmount ?? obj.val;
  let localAmount = "";
  if (rawLocal !== undefined && rawLocal !== null) {
    if (typeof rawLocal === "string" || typeof rawLocal === "number") {
      localAmount = String(rawLocal);
    } else {
      throw new NoteLinkError("INVALID_LOCAL_VALUE", "Local value must be a decimal string.");
    }
  }

  const rawEscrow = obj.escrowId ?? obj.esc;
  let escrowId = "";
  if (rawEscrow !== undefined && rawEscrow !== null) {
    if (typeof rawEscrow === "string") {
      escrowId = rawEscrow;
    } else {
      throw new NoteLinkError("INVALID_ESCROW", "Escrow identifier must be a string.");
    }
  }

  const rawMemo = obj.memo;
  let memo = "";
  if (rawMemo !== undefined && rawMemo !== null) {
    if (typeof rawMemo === "string") {
      memo = rawMemo;
    } else {
      throw new NoteLinkError("INVALID_MEMO", "Memo must be a string.");
    }
  }

  return validatePayload({
    version: 1,
    secret,
    commitment,
    leafIndex,
    amountPerClaimStroops,
    totalClaims,
    mode,
    currency: rawCurrency as SupportedCurrency,
    localAmount,
    escrowId,
    memo,
  });
}

export function hasSensitiveNoteQueryParams(searchOrParams: string | URLSearchParams): boolean {
  const params =
    typeof searchOrParams === "string"
      ? new URLSearchParams(
          searchOrParams.startsWith("?") ? searchOrParams.slice(1) : searchOrParams,
        )
      : searchOrParams;
  for (const [key, value] of params.entries()) {
    const normalized = key.toLowerCase();
    if (
      normalized === "s" ||
      normalized === "secret" ||
      normalized === "note" ||
      (normalized === "v" && value.trim() === "1")
    ) {
      return true;
    }
  }
  return false;
}

export function decodeNoteLink(input: string): DecodedNotePayload {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new NoteLinkError("MISSING_FRAGMENT", "Empty note link or fragment.");
  }

  const hashIdx = trimmed.indexOf("#");
  const beforeHash = hashIdx !== -1 ? trimmed.slice(0, hashIdx) : trimmed;
  const queryIdx = beforeHash.indexOf("?");
  if (queryIdx !== -1) {
    const queryParams = new URLSearchParams(beforeHash.slice(queryIdx + 1));
    if (hasSensitiveNoteQueryParams(queryParams)) {
      throw new NoteLinkError(
        "MISSING_FRAGMENT",
        "Security error: note link secret must reside in URL # fragment, never in ? query string parameters.",
      );
    }
  }

  let fragment = "";
  if (hashIdx !== -1) {
    fragment = trimmed.slice(hashIdx + 1);
  } else if (trimmed.includes("://") || trimmed.includes("?")) {
    throw new NoteLinkError(
      "MISSING_FRAGMENT",
      "Note link must carry payload inside URL # fragment, never in query parameters.",
    );
  } else if (
    trimmed.startsWith("v=") ||
    trimmed.startsWith("note=") ||
    trimmed.includes("&s=")
  ) {
    fragment = trimmed;
  } else {
    throw new NoteLinkError(
      "MISSING_FRAGMENT",
      "Note link must carry payload inside URL # fragment.",
    );
  }

  if (!fragment) {
    throw new NoteLinkError("MISSING_FRAGMENT", "URL # fragment is empty.");
  }

  if (fragment.startsWith("note=")) {
    const decoded = decodeNoteCompatibilityFragment(fragment.slice("note=".length));
    if (decoded instanceof URLSearchParams) {
      return decodeFromParams(decoded);
    }
    return decodeFromObject(decoded);
  }

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(fragment);
  } catch {
    throw new NoteLinkError("MALFORMED_URL", "Malformed URL fragment parameters.");
  }

  return decodeFromParams(params);
}
