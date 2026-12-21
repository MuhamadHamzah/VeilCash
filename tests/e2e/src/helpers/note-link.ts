export const BN254_FR_MODULUS =
  0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;

export const SUPPORTED_CURRENCIES = ["TRY", "EUR", "IDR", "CLP", "USD"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];
export type NoteMode = "voucher" | "drop";

export interface NoteLinkPayload {
  version: 1;
  secret: string;
  commitment: string;
  leafIndex: number;
  amountStroops: string;
  totalClaims: number;
  mode: NoteMode;
  currency: SupportedCurrency;
  localAmount: string;
  escrowId: string;
  memo: string;
}

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;
const ESCROW_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const UINT_RE = /^\d+$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const POSITIVE_DEC_RE = /^\d+(\.\d+)?$/;

export function isValidBn254Hex(hex: string): boolean {
  if (typeof hex !== "string" || !HEX_64_RE.test(hex)) return false;
  const val = BigInt(`0x${hex}`);
  return val > 0n && val < BN254_FR_MODULUS;
}

export function validateNoteLink(payload: NoteLinkPayload): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return { valid: false, errors: ["Payload must be a non-null object"] };
  }

  if (payload.version !== 1) {
    errors.push(`version must be 1, got ${String(payload.version)}`);
  }

  if (!isValidBn254Hex(payload.secret)) {
    errors.push("secret must be 64 hex chars representing 0 < secret < BN254_FR_MODULUS");
  }

  if (!isValidBn254Hex(payload.commitment)) {
    errors.push("commitment must be 64 hex chars representing 0 < commitment < BN254_FR_MODULUS");
  }

  if (!Number.isInteger(payload.leafIndex) || payload.leafIndex < 0 || payload.leafIndex >= 65536) {
    errors.push(`leafIndex must be an integer in 0..65535, got ${String(payload.leafIndex)}`);
  }

  if (typeof payload.amountStroops !== "string" || !POSITIVE_INT_RE.test(payload.amountStroops)) {
    errors.push(`amountStroops must be a positive integer decimal string, got ${String(payload.amountStroops)}`);
  }

  if (payload.mode !== "voucher" && payload.mode !== "drop") {
    errors.push(`mode must be "voucher" or "drop", got ${String(payload.mode)}`);
  }

  if (!Number.isInteger(payload.totalClaims)) {
    errors.push(`totalClaims must be an integer, got ${String(payload.totalClaims)}`);
  } else if (payload.mode === "voucher" && payload.totalClaims !== 1) {
    errors.push(`totalClaims must be 1 for voucher mode, got ${String(payload.totalClaims)}`);
  } else if (payload.mode === "drop" && (payload.totalClaims < 2 || payload.totalClaims > 100)) {
    errors.push(`totalClaims must be in 2..100 for drop mode, got ${String(payload.totalClaims)}`);
  }

  if (!SUPPORTED_CURRENCIES.includes(payload.currency)) {
    errors.push(`currency must be one of ${SUPPORTED_CURRENCIES.join(", ")}, got ${String(payload.currency)}`);
  }

  if (
    typeof payload.localAmount !== "string" ||
    (payload.localAmount !== "" &&
      (!POSITIVE_DEC_RE.test(payload.localAmount) ||
        !Number.isFinite(Number(payload.localAmount)) ||
        Number(payload.localAmount) <= 0))
  ) {
    errors.push(`localAmount must be empty or a positive decimal string, got ${String(payload.localAmount)}`);
  }

  if (
    typeof payload.escrowId !== "string" ||
    (payload.escrowId !== "" && !ESCROW_ID_RE.test(payload.escrowId))
  ) {
    errors.push("escrowId must be empty or 1-128 alphanumeric, hyphen, or underscore characters");
  }

  if (typeof payload.memo !== "string" || payload.memo.length > 280) {
    errors.push("memo must be a string with length <= 280");
  }

  return { valid: errors.length === 0, errors };
}

export function buildNoteLink(baseUrl: string, payload: NoteLinkPayload): string {
  const validation = validateNoteLink(payload);
  if (!validation.valid) {
    throw new Error(`Invalid NoteLinkPayload: ${validation.errors.join("; ")}`);
  }

  const u = new URL(baseUrl);
  const basePath = u.pathname.replace(/\/+$/, "");
  if (basePath.endsWith("/claim") || basePath.endsWith("/claim.html")) {
    u.pathname = basePath;
  } else {
    u.pathname = `${basePath}/claim`;
  }
  u.search = "";

  const params = new URLSearchParams();
  params.set("v", "1");
  params.set("s", payload.secret.toLowerCase());
  params.set("c", payload.commitment.toLowerCase());
  params.set("i", String(payload.leafIndex));
  params.set("a", payload.amountStroops);
  params.set("n", String(payload.totalClaims));
  params.set("m", payload.mode);
  params.set("cur", payload.currency);
  params.set("val", payload.localAmount);
  params.set("esc", payload.escrowId);
  params.set("memo", payload.memo);

  u.hash = params.toString();
  return u.toString();
}

function parseStrictInt(raw: string | null, fieldName: string): number {
  if (raw === null || !UINT_RE.test(raw)) {
    throw new Error(`Missing or invalid integer field "${fieldName}": ${String(raw)}`);
  }
  const num = Number(raw);
  if (!Number.isSafeInteger(num)) {
    throw new Error(`Integer overflow for "${fieldName}": ${raw}`);
  }
  return num;
}

function normalizeMode(raw: string | null): NoteMode {
  if (raw === "voucher" || raw === "0") return "voucher";
  if (raw === "drop" || raw === "1") return "drop";
  return raw as NoteMode;
}

function decodeNoteCompatibilityFragment(rawNoteValue: string): URLSearchParams | Record<string, unknown> {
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

  let utf8: string;
  try {
    utf8 = Buffer.from(decoded, "base64url").toString("utf8");
  } catch {
    throw new Error("Malformed #note= fragment encoding");
  }

  if (utf8.trim().startsWith("{")) {
    const obj: unknown = JSON.parse(utf8);
    if (typeof obj !== "object" || obj === null || Array.isArray(obj)) {
      throw new Error("Malformed JSON inside #note= fragment");
    }
    return obj as Record<string, unknown>;
  }

  if (utf8.includes("=")) {
    return new URLSearchParams(utf8);
  }

  throw new Error("Unrecognized #note= fragment payload");
}

function payloadFromParams(params: URLSearchParams): NoteLinkPayload {
  const version = parseStrictInt(params.get("v"), "v");
  const secret = (params.get("s") ?? "").trim().toLowerCase();
  const commitment = (params.get("c") ?? "").trim().toLowerCase();
  const leafIndex = parseStrictInt(params.get("i"), "i");
  const amountStroops = (params.get("a") ?? "").trim();
  const totalClaims = parseStrictInt(params.get("n"), "n");
  const mode = normalizeMode(params.get("m"));
  const currency = (params.get("cur") ?? "").trim() as SupportedCurrency;
  const localAmount = (params.get("val") ?? "").trim();
  const escrowId = (params.get("esc") ?? "").trim();
  const memo = params.get("memo") ?? "";

  return {
    version: version as 1,
    secret,
    commitment,
    leafIndex,
    amountStroops,
    totalClaims,
    mode,
    currency,
    localAmount,
    escrowId,
    memo,
  };
}

function payloadFromObject(obj: Record<string, unknown>): NoteLinkPayload {
  const rawVersion = obj.version ?? obj.v;
  const version = typeof rawVersion === "number" ? rawVersion : parseStrictInt(String(rawVersion ?? ""), "version");

  const secret = String(obj.secret ?? obj.s ?? "").trim().toLowerCase();
  const commitment = String(obj.commitment ?? obj.c ?? "").trim().toLowerCase();

  const rawLeafIndex = obj.leafIndex ?? obj.i;
  const leafIndex =
    typeof rawLeafIndex === "number" ? rawLeafIndex : parseStrictInt(String(rawLeafIndex ?? ""), "leafIndex");

  const amountStroops = String(obj.amountPerClaimStroops ?? obj.amountStroops ?? obj.a ?? "").trim();

  const rawTotalClaims = obj.totalClaims ?? obj.n;
  const totalClaims =
    typeof rawTotalClaims === "number"
      ? rawTotalClaims
      : parseStrictInt(String(rawTotalClaims ?? ""), "totalClaims");

  const mode = normalizeMode(String(obj.mode ?? obj.m ?? ""));
  const currency = String(obj.currency ?? obj.cur ?? "").trim() as SupportedCurrency;
  const localAmount = String(obj.localAmount ?? obj.val ?? "").trim();
  const escrowId = String(obj.escrowId ?? obj.esc ?? "").trim();
  const memo = obj.memo !== undefined && obj.memo !== null ? String(obj.memo) : "";

  return {
    version: version as 1,
    secret,
    commitment,
    leafIndex,
    amountStroops,
    totalClaims,
    mode,
    currency,
    localAmount,
    escrowId,
    memo,
  };
}

export function parseNoteLink(url: string): NoteLinkPayload {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error(`Invalid note link URL: ${url}`);
  }

  const queryParams = new URLSearchParams(u.search);
  for (const [key, val] of queryParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (
      lowerKey === "s" ||
      lowerKey === "secret" ||
      lowerKey === "note" ||
      (lowerKey === "v" && val.trim() === "1")
    ) {
      throw new Error("Note link secret must reside in # fragment, never in ? query string");
    }
  }

  const rawFragment = u.hash.startsWith("#") ? u.hash.slice(1) : u.hash;
  if (!rawFragment) {
    throw new Error("Missing # fragment in note link URL");
  }

  let payload: NoteLinkPayload;
  if (rawFragment.startsWith("note=")) {
    const decoded = decodeNoteCompatibilityFragment(rawFragment.slice("note=".length));
    if (decoded instanceof URLSearchParams) {
      payload = payloadFromParams(decoded);
    } else {
      payload = payloadFromObject(decoded);
    }
  } else {
    const params = new URLSearchParams(rawFragment);
    payload = payloadFromParams(params);
  }

  const validation = validateNoteLink(payload);
  if (!validation.valid) {
    throw new Error(`Invalid note link payload: ${validation.errors.join("; ")}`);
  }

  return payload;
}
