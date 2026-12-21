import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { computeEscrowTag } from "../../escrow/trustless-work";
import { PoseidonMerkleTree } from "../../zk/merkle";
import { computeCommitment, computeNullifier } from "../../zk/prover";
import {
  buildComplianceReceipt,
  formatStroopsAsUsdc,
  normalizeExternalReceipt,
  verifyReceiptOffline,
  type ComplianceReceipt,
} from "../receipt";

describe("compliance/receipt", () => {
  it("builds and verifies a Selective Disclosure ComplianceReceipt offline", async () => {
    const secret = 0xabcdef1234567890abcdef1234567890n;
    const amountStroops = 250_000_000n;
    const totalClaims = 3;
    const claimIndex = 1;
    const mode = 1 as const;
    const escrowId = "escrow-milestone-9";
    const escrowTag = computeEscrowTag(escrowId);

    const commitment = await computeCommitment(secret, amountStroops, totalClaims, mode, escrowTag);
    const nullifier = await computeNullifier(secret, claimIndex);
    const tree = await PoseidonMerkleTree.create([commitment]);
    const merkleRoot = await tree.getRoot();
    const recipient = Keypair.random().publicKey();

    expect(formatStroopsAsUsdc(amountStroops)).toBe("25.0000000");

    const receipt = await buildComplianceReceipt({
      secret,
      noteCommitment: commitment,
      nullifierHash: nullifier,
      merkleRoot,
      amountStroops,
      totalClaims,
      claimIndex,
      localCurrency: "EUR",
      localAmount: "23.15",
      mode,
      recipient,
      depositTxHash: "dep_tx_01",
      claimTxHash: "claim_tx_01",
      escrowId,
      contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    });

    const basic = await verifyReceiptOffline(receipt);
    expect(basic.valid).toBe(true);
    expect(basic.disclosureVerified).toBe(false);

    const disclosed = await verifyReceiptOffline(receipt, { secret });
    expect(disclosed.valid).toBe(true);
    expect(disclosed.disclosureVerified).toBe(true);

    const wrongSecret = await verifyReceiptOffline(receipt, { secret: secret + 1n });
    expect(wrongSecret.valid).toBe(false);
    expect(wrongSecret.disclosureVerified).toBe(false);
  });

  it("rejects tampered recipient, viewingTag, or proofVerified=false", async () => {
    const secret = 424242n;
    const commitment = await computeCommitment(secret, 10_000_000n, 1, 0, 0n);
    const nullifier = await computeNullifier(secret, 0);
    const receipt = await buildComplianceReceipt({
      secret,
      noteCommitment: commitment,
      nullifierHash: nullifier,
      merkleRoot: 12345n,
      amountStroops: 10_000_000n,
      totalClaims: 1,
      claimIndex: 0,
      localCurrency: "USD",
      localAmount: "1.00",
      mode: 0,
      recipient: Keypair.random().publicKey(),
      depositTxHash: "dep",
      claimTxHash: "claim",
    });

    const tampered = {
      ...receipt,
      recipient: "INVALID_ADDRESS",
      proofVerified: false,
    };
    const res = await verifyReceiptOffline(tampered);
    expect(res.valid).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects spoofed amountUsdc that does not match amountStroops", async () => {
    const secret = 999111222n;
    const amountStroops = 15_000_000n;
    const commitment = await computeCommitment(secret, amountStroops, 1, 0, 0n);
    const nullifier = await computeNullifier(secret, 0);
    const receipt = await buildComplianceReceipt({
      secret,
      noteCommitment: commitment,
      nullifierHash: nullifier,
      merkleRoot: 12345n,
      amountStroops,
      totalClaims: 1,
      claimIndex: 0,
      localCurrency: "USD",
      localAmount: "1.50",
      mode: 0,
      recipient: Keypair.random().publicKey(),
      depositTxHash: "dep",
      claimTxHash: "claim",
    });

    const spoofed = {
      ...receipt,
      amountUsdc: "999999.0000000",
    };

    const basicSpoofed = await verifyReceiptOffline(spoofed);
    expect(basicSpoofed.valid).toBe(false);
    expect(basicSpoofed.errors.some((e) => e.includes("amountUsdc mismatch"))).toBe(true);

    const disclosedSpoofed = await verifyReceiptOffline(spoofed, { secret });
    expect(disclosedSpoofed.valid).toBe(false);
    expect(disclosedSpoofed.errors.some((e) => e.includes("amountUsdc mismatch"))).toBe(true);
  });

  it("rejects receipts containing secret, secretkey, secret_key, or mnemonic fields and handles cyclic objects", async () => {
    const secret = 777888999n;
    const commitment = await computeCommitment(secret, 10_000_000n, 1, 0, 0n);
    const nullifier = await computeNullifier(secret, 0);
    const baseReceipt = await buildComplianceReceipt({
      secret,
      noteCommitment: commitment,
      nullifierHash: nullifier,
      merkleRoot: 12345n,
      amountStroops: 10_000_000n,
      totalClaims: 1,
      claimIndex: 0,
      localCurrency: "USD",
      localAmount: "1.00",
      mode: 0,
      recipient: Keypair.random().publicKey(),
      depositTxHash: "dep",
      claimTxHash: "claim",
    });

    for (const key of ["secret", "secretKey", "secret_key", "mnemonic", "SECRET"]) {
      const topLevel = { ...baseReceipt, [key]: "SSECRETKEYVALUE" };
      expect(() => normalizeExternalReceipt(topLevel)).toThrow(/forbidden/i);

      const nested = { ...baseReceipt, meta: { nested: { [key]: "word1 word2" } } };
      expect(() => normalizeExternalReceipt(nested)).toThrow(/forbidden/i);

      const offlineRes = await verifyReceiptOffline(topLevel as unknown as ComplianceReceipt);
      expect(offlineRes.valid).toBe(false);
      expect(offlineRes.errors.some((e) => /forbidden/i.test(e))).toBe(true);
    }

    const cyclic: Record<string, unknown> = { ...baseReceipt };
    cyclic.self = cyclic;
    const normalized = normalizeExternalReceipt(cyclic);
    expect(normalized.version).toBe(1);
  });
});
