import { describe, expect, it } from "vitest";
import {
  BN254_FQ_MODULUS,
  BN254_FR_MODULUS,
  assertFr,
  bytes32BEToFr,
  frToBytes32BE,
  frToHex,
  hexToBytes32,
  poseidonHash,
  randomFr,
  sha256_248,
  toFq,
  toFr,
} from "../field";

describe("zk/field", () => {
  it("validates Fr boundaries and rejects negative or >= BN254_FR_MODULUS", () => {
    expect(assertFr(0n)).toBe(0n);
    expect(assertFr(BN254_FR_MODULUS - 1n)).toBe(BN254_FR_MODULUS - 1n);
    expect(() => assertFr(-1n)).toThrow(RangeError);
    expect(() => assertFr(BN254_FR_MODULUS)).toThrow(RangeError);
    expect(() => toFr(BN254_FQ_MODULUS)).toThrow(RangeError); // Fq > Fr
    expect(() => toFr("0x")).toThrow(RangeError);
    expect(() => toFr("abc")).toThrow(RangeError);
    expect(() => toFr("1.5")).toThrow(RangeError);
    expect(() => toFq("0x")).toThrow(RangeError);
    expect(() => toFq("abc")).toThrow(RangeError);
  });

  it("roundtrips 32-byte big-endian Fr encodings", () => {
    const val = 0x123456789abcdef0112233445566778899aabbccddeeff00123456789abcdef0n % BN254_FR_MODULUS;
    const bytes = frToBytes32BE(val);
    expect(bytes.length).toBe(32);
    expect(bytes32BEToFr(bytes)).toBe(val);
    expect(frToHex(val)).toHaveLength(64);
    expect(hexToBytes32(frToHex(val, true))).toEqual(bytes);
  });

  it("masks top byte in sha256_248 so output is deterministic and < 2^248 < Fr", () => {
    const addr = "GDZ55L6Q5X2J6R5V4Y3K6N6D7H5E7Q5K2Y4T5J3O7Q6F5G7M6X5H2ABC";
    const h1 = sha256_248(addr);
    const h2 = sha256_248(new TextEncoder().encode(addr));
    expect(h1).toBe(h2);
    expect(h1).toBeGreaterThanOrEqual(0n);
    expect(h1).toBeLessThan(1n << 248n);
    expect(h1).toBeLessThan(BN254_FR_MODULUS);
    const bytes = frToBytes32BE(h1);
    expect(bytes[0]).toBe(0x00);
  });

  it("computes deterministic BN254 Poseidon hashes for 1..5 inputs and rejects invalid arity", async () => {
    const h1 = await poseidonHash([1n]);
    const h1Repeat = await poseidonHash([1n]);
    expect(h1).toBe(h1Repeat);
    expect(h1).toBeGreaterThan(0n);
    expect(h1).toBeLessThan(BN254_FR_MODULUS);

    const h2 = await poseidonHash([1n, 2n]);
    const h5 = await poseidonHash([1n, 2n, 3n, 4n, 5n]);
    expect(h2).not.toBe(h5);

    await expect(poseidonHash([])).rejects.toThrow(RangeError);
    await expect(poseidonHash([1n, 2n, 3n, 4n, 5n, 6n])).rejects.toThrow(RangeError);
    await expect(poseidonHash([BN254_FR_MODULUS])).rejects.toThrow(RangeError);
  });

  it("generates non-zero CSPRNG Fr scalars", () => {
    const a = randomFr();
    const b = randomFr();
    expect(a).toBeGreaterThan(0n);
    expect(a).toBeLessThan(BN254_FR_MODULUS);
    expect(a).not.toBe(b);
  });
});
