import { describe, expect, it } from "vitest";
import type { Groth16Proof } from "snarkjs";
import { BN254_FQ_MODULUS, BN254_FR_MODULUS, frToBytes32BE, poseidonHash } from "../field";
import { PoseidonMerkleTree } from "../merkle";
import {
  buildCircuitInputs,
  computeCommitment,
  computeNullifier,
  computeViewingTag,
  serializeProofForSoroban,
  serializePublicSignalsForSoroban,
} from "../prover";

describe("zk/prover", () => {
  it("computes commitment, nullifier, and viewingTag matching Poseidon(5)/Poseidon(2)", async () => {
    const secret = 1234567890123456789n;
    const amountPerClaim = 10_000_000n;
    const totalClaims = 4;
    const modeTag = 1;
    const escrowTag = 7777n;

    const commitment = await computeCommitment(secret, amountPerClaim, totalClaims, modeTag, escrowTag);
    expect(commitment).toBe(await poseidonHash([secret, amountPerClaim, 4n, 1n, escrowTag]));

    const nullifier0 = await computeNullifier(secret, 0);
    const nullifier1 = await computeNullifier(secret, 1);
    expect(nullifier0).toBe(await poseidonHash([secret, 0n]));
    expect(nullifier0).not.toBe(nullifier1);

    const viewingTag = await computeViewingTag(secret);
    expect(viewingTag).toBe(await poseidonHash([secret, 999n]));
  });

  it("serializes G1 points (64B BE) and swaps G2 coordinates to Soroban [x_c1, x_c0, y_c1, y_c0] (128B BE)", () => {
    const ax = 0x01n;
    const ay = 0x02n;
    const x_c0 = 0x11n;
    const x_c1 = 0x22n;
    const y_c0 = 0x33n;
    const y_c1 = 0x44n;
    const cx = 0x55n;
    const cy = 0x66n;

    const mockProof: Groth16Proof = {
      pi_a: [ax.toString(10), ay.toString(10), "1"],
      pi_b: [
        [x_c0.toString(10), x_c1.toString(10)],
        [y_c0.toString(10), y_c1.toString(10)],
        ["1", "0"],
      ],
      pi_c: [cx.toString(10), cy.toString(10), "1"],
      protocol: "groth16",
      curve: "bn128",
    };

    const soroban = serializeProofForSoroban(mockProof);
    expect(soroban.a).toHaveLength(64);
    expect(soroban.b).toHaveLength(128);
    expect(soroban.c).toHaveLength(64);

    // G1 a: x (0..31) || y (32..63)
    expect(soroban.a[31]).toBe(0x01);
    expect(soroban.a[63]).toBe(0x02);

    // G2 b: x_c1 (0..31) || x_c0 (32..63) || y_c1 (64..95) || y_c0 (96..127)
    expect(soroban.b[31]).toBe(0x22);
    expect(soroban.b[63]).toBe(0x11);
    expect(soroban.b[95]).toBe(0x44);
    expect(soroban.b[127]).toBe(0x33);

    // G1 c: x (0..31) || y (32..63)
    expect(soroban.c[31]).toBe(0x55);
    expect(soroban.c[63]).toBe(0x66);

    const outOfFq: Groth16Proof = {
      ...mockProof,
      pi_a: [BN254_FQ_MODULUS.toString(10), "1", "1"],
    };
    expect(() => serializeProofForSoroban(outOfFq)).toThrow(RangeError);
  });

  it("serializes exact 7-element publicSignals order and builds circuit witness inputs", async () => {
    const secret = 987654321n;
    const commitment = await computeCommitment(secret, 50_000_000n, 2, 1, 0n);
    const tree = await PoseidonMerkleTree.create([commitment]);
    const merkleProof = await tree.getProof(0);

    const built = await buildCircuitInputs({
      secret,
      claimIndex: 1,
      merkleProof,
      recipientAddress: "GDZ55L6Q5X2J6R5V4Y3K6N6D7H5E7Q5K2Y4T5J3O7Q6F5G7M6X5H2ABC",
      amountPerClaimStroops: 50_000_000n,
      totalClaims: 2,
      mode: 1,
      escrowTag: 0n,
    });

    const signals = [
      built.signals.root,
      built.signals.nullifierHash,
      built.signals.recipientHash,
      built.signals.amountPerClaim,
      built.signals.totalClaims,
      built.signals.modeTag,
      built.signals.escrowTag,
    ];

    const serialized = serializePublicSignalsForSoroban(signals);
    expect(serialized).toHaveLength(7);
    expect(serialized[0]).toEqual(frToBytes32BE(merkleProof.root));
    expect(serialized[1]).toEqual(frToBytes32BE(built.nullifierHash));
    expect(serialized[2]).toEqual(frToBytes32BE(built.recipientHash));
    expect(serialized[3]).toEqual(frToBytes32BE(50_000_000n));
    expect(serialized[4]).toEqual(frToBytes32BE(2n));
    expect(serialized[5]).toEqual(frToBytes32BE(1n));
    expect(serialized[6]).toEqual(frToBytes32BE(0n));

    expect(() => serializePublicSignalsForSoroban(["1", "2"])).toThrow(RangeError);
    expect(() => serializePublicSignalsForSoroban([...signals.slice(0, 6), BN254_FR_MODULUS.toString()])).toThrow(
      RangeError,
    );

    await expect(
      buildCircuitInputs({
        secret,
        claimIndex: 0,
        merkleProof,
        recipientAddress: "GDZ55L6Q5X2J6R5V4Y3K6N6D7H5E7Q5K2Y4T5J3O7Q6F5G7M6X5H2ABC",
        amountPerClaimStroops: 50_000_000n,
        totalClaims: 3,
        mode: 0,
        escrowTag: 0n,
      }),
    ).rejects.toThrow(RangeError);

    await expect(
      buildCircuitInputs({
        secret,
        claimIndex: 0,
        merkleProof,
        recipientAddress: "GDZ55L6Q5X2J6R5V4Y3K6N6D7H5E7Q5K2Y4T5J3O7Q6F5G7M6X5H2ABC",
        amountPerClaimStroops: 50_000_000n,
        totalClaims: 1,
        mode: 1,
        escrowTag: 0n,
      }),
    ).rejects.toThrow(RangeError);
  });
});
