import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { TESTNET_USDC_SAC_ID } from "../../stellar/constants";
import { BN254_FR_MODULUS } from "../..//zk/field";
import {
  VeilCashEscrowClient,
  buildApproveMilestoneArgs,
  buildChangeMilestoneStatusArgs,
  buildFundEscrowArgs,
  buildInitializeEscrowArgs,
  buildReleaseFundsArgs,
  computeEscrowTag,
  deriveEscrowIdBytes32,
} from "../trustless-work";

describe("escrow/trustless-work", () => {
  it("computes deterministic 248-bit escrowTag and returns 0n when empty", () => {
    expect(computeEscrowTag("")).toBe(0n);
    expect(computeEscrowTag(undefined)).toBe(0n);

    const tag1 = computeEscrowTag("invoice-2026-001");
    const tag2 = computeEscrowTag("invoice-2026-001");
    expect(tag1).toBe(tag2);
    expect(tag1).toBeGreaterThan(0n);
    expect(tag1).toBeLessThan(1n << 248n);
    expect(tag1).toBeLessThan(BN254_FR_MODULUS);

    const bytes = deriveEscrowIdBytes32("invoice-2026-001");
    expect(bytes).toHaveLength(32);
    expect(bytes[0]).toBe(0x00);
  });

  it("selects API mode when apiKey is set and soroban-direct when unset or whitespace-only", () => {
    const direct = new VeilCashEscrowClient({ apiKey: "", contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM" });
    expect(direct.getMode()).toBe("soroban-direct");

    const whitespace = new VeilCashEscrowClient({
      apiKey: "   ",
      contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
    });
    expect(whitespace.getMode()).toBe("soroban-direct");
    expect(whitespace.apiKey).toBe("");

    const api = new VeilCashEscrowClient({ apiKey: "tw_test_key" });
    expect(api.getMode()).toBe("trustless-work-api");
  });

  it("encodes Soroban ScVal arguments for veilcash_escrow lifecycle methods", () => {
    const creator = Keypair.random().publicKey();
    const approver = Keypair.random().publicKey();
    const recipient = Keypair.random().publicKey();

    const initArgs = buildInitializeEscrowArgs({
      escrowId: "escrow-42",
      creator,
      approver,
      recipient,
      token: TESTNET_USDC_SAC_ID,
      amountStroops: 100_000_000n,
      milestoneTitle: "Deliver design audit",
    });
    expect(initArgs).toHaveLength(7);
    expect(initArgs[0].switch().name).toBe("scvBytes");
    expect(initArgs[1].switch().name).toBe("scvAddress");
    expect(initArgs[5].switch().name).toBe("scvI128");
    expect(initArgs[6].switch().name).toBe("scvString");

    expect(buildFundEscrowArgs("escrow-42", creator)).toHaveLength(2);
    expect(buildChangeMilestoneStatusArgs("escrow-42", recipient, "completed")).toHaveLength(3);
    expect(buildApproveMilestoneArgs("escrow-42", approver)).toHaveLength(2);
    expect(buildReleaseFundsArgs("escrow-42", approver)).toHaveLength(2);
  });
});
