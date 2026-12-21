import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_AMOUNT_PER_CLAIM_STROOPS,
  MAX_TOTAL_AMOUNT_STROOPS,
  createCashNote,
  stroopsToUsdc,
  usdcToStroops,
} from "../notes";
import type { VeilCashVaultClient, VaultSigner } from "../stellar/vault";

function makeDummySigner(): VaultSigner {
  return {
    address: Keypair.random().publicKey(),
    signXdr: async (xdr) => xdr,
  };
}

describe("lib/notes", () => {
  it("accepts amounts up to (2^64 - 1) stroops and rejects >= 2^64 stroops", () => {
    const maxUsdc = stroopsToUsdc(MAX_AMOUNT_PER_CLAIM_STROOPS, 7);
    expect(usdcToStroops(maxUsdc)).toBe(MAX_AMOUNT_PER_CLAIM_STROOPS);

    const overflowUsdc = stroopsToUsdc(MAX_AMOUNT_PER_CLAIM_STROOPS + 1n, 7);
    expect(() => usdcToStroops(overflowUsdc)).toThrow(RangeError);
    expect(() => usdcToStroops(overflowUsdc)).toThrow(/max|exceed|limit|overflow/i);

    expect(() => usdcToStroops("99999999999999999999999999999999")).toThrow(RangeError);
    expect(() => usdcToStroops("99999999999999999999999999999999")).toThrow(
      /max|exceed|limit|overflow/i,
    );
  });

  it("rejects out-of-range amounts and totalClaims before calling vault.deposit", async () => {
    const depositSpy = vi.fn();
    const fakeVault = { deposit: depositSpy } as unknown as VeilCashVaultClient;
    const signer = makeDummySigner();

    await expect(
      createCashNote(
        signer,
        {
          amountPerClaimUsdc: "1844674407370.9551616",
          totalClaims: 1,
          currency: "USD",
          localAmount: "",
          escrowId: "",
          memo: "",
        },
        () => {},
        fakeVault,
      ),
    ).rejects.toThrow(/max|exceed|limit|overflow/i);

    await expect(
      createCashNote(
        signer,
        {
          amountPerClaimUsdc: "1.00",
          totalClaims: 101,
          currency: "USD",
          localAmount: "",
          escrowId: "",
          memo: "",
        },
        () => {},
        fakeVault,
      ),
    ).rejects.toThrow(/max|exceed|limit|overflow/i);

    await expect(
      createCashNote(
        signer,
        {
          amountPerClaimUsdc: "1.00",
          totalClaims: 0,
          currency: "USD",
          localAmount: "",
          escrowId: "",
          memo: "",
        },
        () => {},
        fakeVault,
      ),
    ).rejects.toThrow(RangeError);

    expect(depositSpy).not.toHaveBeenCalled();
    expect(MAX_TOTAL_AMOUNT_STROOPS).toBe((1n << 127n) - 1n);
  });
});
