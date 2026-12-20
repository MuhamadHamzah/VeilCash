import { sha256 } from "@noble/hashes/sha256";
import type { PoseidonHasher } from "circomlibjs";

export const BN254_FR_MODULUS =
  0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;

export const BN254_FQ_MODULUS =
  0x30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47n;

let poseidonPromise: Promise<PoseidonHasher> | null = null;

async function getPoseidon(): Promise<PoseidonHasher> {
  if (!poseidonPromise) {
    poseidonPromise = import("circomlibjs").then((mod) => mod.buildPoseidon("bn128"));
  }
  return poseidonPromise;
}

export function assertFr(value: bigint, label = "value"): bigint {
  if (value < 0n || value >= BN254_FR_MODULUS) {
    throw new RangeError(`${label} (${value}) is outside BN254 Fr [0, ${BN254_FR_MODULUS}).`);
  }
  return value;
}

export function assertFq(value: bigint, label = "value"): bigint {
  if (value < 0n || value >= BN254_FQ_MODULUS) {
    throw new RangeError(`${label} (${value}) is outside BN254 Fq [0, ${BN254_FQ_MODULUS}).`);
  }
  return value;
}

function parseFieldInput(input: bigint | number | string | Uint8Array): bigint {
  if (typeof input === "bigint") {
    return input;
  }
  if (typeof input === "number") {
    if (!Number.isSafeInteger(input) || input < 0) {
      throw new RangeError(`Unsafe or negative integer input: ${input}`);
    }
    return BigInt(input);
  }
  if (input instanceof Uint8Array) {
    let acc = 0n;
    for (const byte of input) {
      acc = (acc << 8n) | BigInt(byte);
    }
    return acc;
  }
  const trimmed = input.trim();
  if (!trimmed) {
    throw new RangeError("Empty field element string.");
  }
  try {
    return BigInt(trimmed);
  } catch {
    throw new RangeError(`Invalid field element string: "${input}".`);
  }
}

export function toFr(input: bigint | number | string | Uint8Array): bigint {
  return assertFr(parseFieldInput(input), "Fr");
}

export function toFq(input: bigint | number | string | Uint8Array): bigint {
  return assertFq(parseFieldInput(input), "Fq");
}

function bigintToBytes32BE(value: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let cur = value;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(cur & 0xffn);
    cur >>= 8n;
  }
  return out;
}

export function frToBytes32BE(value: bigint): Uint8Array {
  return bigintToBytes32BE(assertFr(value, "Fr"));
}

export function fqToBytes32BE(value: bigint): Uint8Array {
  return bigintToBytes32BE(assertFq(value, "Fq"));
}

export function bytes32BEToFr(bytes: Uint8Array, strict = true): bigint {
  if (bytes.length !== 32) {
    throw new RangeError(`Expected 32 bytes, got ${bytes.length}.`);
  }
  let acc = 0n;
  for (const byte of bytes) {
    acc = (acc << 8n) | BigInt(byte);
  }
  return strict ? assertFr(acc, "bytes32BEToFr") : acc;
}

export function frToHex(value: bigint, prefix0x = false): string {
  const hex = assertFr(value, "Fr").toString(16).padStart(64, "0");
  return prefix0x ? `0x${hex}` : hex;
}

export function hexToBytes32(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new RangeError(`Expected 32-byte (64-char) hex string, got "${hex}".`);
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Canonical 248-bit SHA-256 reduction matching Soroban Rust:
 *   let mut b = env.crypto().sha256(&bytes).to_array();
 *   b[0] = 0;
 * Masking the top byte guarantees 0 <= out < 2^248 < BN254_FR_MODULUS.
 */
export function sha256_248(input: string | Uint8Array): bigint {
  const rawBytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const digest = sha256(rawBytes);
  const masked = new Uint8Array(digest);
  masked[0] = 0x00;
  return bytes32BEToFr(masked, true);
}

/**
 * BN254 Poseidon hash matching circomlib / soroban-poseidon = "30.0.0" (T in 2..6 => 1..5 inputs).
 */
export async function poseidonHash(inputs: bigint[]): Promise<bigint> {
  if (inputs.length < 1 || inputs.length > 5) {
    throw new RangeError(`poseidonHash supports 1..5 inputs, got ${inputs.length}.`);
  }
  const validated = inputs.map((x, idx) => assertFr(x, `poseidonInput[${idx}]`));
  const poseidon = await getPoseidon();
  const res = poseidon(validated);
  return poseidon.F.toObject(res);
}

/**
 * Cryptographically secure random non-zero BN254 scalar element.
 */
export function randomFr(): bigint {
  if (typeof globalThis.crypto === "undefined" || typeof globalThis.crypto.getRandomValues !== "function") {
    throw new Error("CSPRNG crypto.getRandomValues is unavailable.");
  }
  const buf = new Uint8Array(32);
  while (true) {
    globalThis.crypto.getRandomValues(buf);
    buf[0] &= 0x1f; // <= 2^253 - 1 for fast rejection sampling
    const candidate = bytes32BEToFr(buf, false);
    if (candidate > 0n && candidate < BN254_FR_MODULUS) {
      return candidate;
    }
  }
}
