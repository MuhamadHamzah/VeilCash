import { describe, expect, it } from "vitest";
import {
  BN254_FR_MODULUS,
  NoteLinkError,
  SUPPORTED_CURRENCIES,
  decodeNoteLink,
  encodeNoteLink,
} from "../note-link";

const sampleSecret = 0x1a2b3c4d5e6f708192a3b4c5d6e7f809102132435465768798a9bacbdcedfe01n;
const sampleCommitment = 0x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20n;

describe("zk/note-link", () => {
  it("roundtrips 1-on-1 voucher and multi-claim drop links across all 5 currencies inside URL fragment only", () => {
    for (const currency of SUPPORTED_CURRENCIES) {
      const link = encodeNoteLink({
        secret: sampleSecret,
        commitment: sampleCommitment,
        leafIndex: 7,
        amountPerClaimStroops: 250_000_000n,
        totalClaims: currency === "IDR" ? 5 : 1,
        mode: currency === "IDR" ? 1 : 0,
        currency,
        localAmount: "412500.50",
        escrowId: currency === "EUR" ? "escrow_order_42" : "",
        memo: "Coffee & rent split",
      });

      const url = new URL(link);
      expect(url.search).toBe("");
      expect(url.hash.startsWith("#v=1&")).toBe(true);

      const decoded = decodeNoteLink(link);
      expect(decoded.version).toBe(1);
      expect(decoded.secret).toBe(sampleSecret);
      expect(decoded.commitment).toBe(sampleCommitment);
      expect(decoded.leafIndex).toBe(7);
      expect(decoded.amountPerClaimStroops).toBe(250_000_000n);
      expect(decoded.totalClaims).toBe(currency === "IDR" ? 5 : 1);
      expect(decoded.mode).toBe(currency === "IDR" ? 1 : 0);
      expect(decoded.currency).toBe(currency);
      expect(decoded.localAmount).toBe("412500.50");
      expect(decoded.escrowId).toBe(currency === "EUR" ? "escrow_order_42" : "");
      expect(decoded.memo).toBe("Coffee & rent split");
    }
  });

  it("rejects query-only links, bad Fr scalars, mode/totalClaims mismatches, and unsupported currencies", () => {
    expect(() => decodeNoteLink("https://veilcash.pro/claim?v=1&s=00")).toThrow(NoteLinkError);

    const valid = encodeNoteLink({
      secret: sampleSecret,
      commitment: sampleCommitment,
      leafIndex: 0,
      amountPerClaimStroops: 10_000_000n,
      totalClaims: 1,
      mode: 0,
      currency: "USD",
    });

    const overFr = BN254_FR_MODULUS.toString(16).padStart(64, "0");
    expect(() => decodeNoteLink(valid.replace(sampleSecret.toString(16).padStart(64, "0"), overFr))).toThrow(
      NoteLinkError,
    );

    expect(() => decodeNoteLink(valid.replace("m=0", "m=1"))).toThrow(NoteLinkError);
    expect(() => decodeNoteLink(valid.replace("cur=USD", "cur=JPY"))).toThrow(NoteLinkError);
    expect(() => decodeNoteLink(valid.replace("a=10000000", "a=0"))).toThrow(NoteLinkError);
  });

  it("rejects query-string secret leak URLs with NoteLinkError(MISSING_FRAGMENT)", () => {
    const sHex = sampleSecret.toString(16).padStart(64, "0");
    const cHex = sampleCommitment.toString(16).padStart(64, "0");
    const leakUrls = [
      `https://veilcash.pro/claim?src=qr&v=1&s=${sHex}&c=${cHex}&i=0&a=10000000&n=1&m=0&cur=USD`,
      `https://veilcash.pro/claim/?leak=1&s=${sHex}&v=1&c=${cHex}&i=0&a=10000000&n=1&m=0&cur=USD`,
      `/claim?v=1&s=${sHex}&c=${cHex}&i=0&a=10000000&n=1&m=0&cur=USD`,
    ];

    for (const leakUrl of leakUrls) {
      let caught: unknown;
      try {
        decodeNoteLink(leakUrl);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(NoteLinkError);
      expect((caught as NoteLinkError).code).toBe("MISSING_FRAGMENT");
    }
  });

  it("rejects unsafe baseUrl schemes in encodeNoteLink and control characters in memo", () => {
    const payload = {
      secret: sampleSecret,
      commitment: sampleCommitment,
      leafIndex: 0,
      amountPerClaimStroops: 10_000_000n,
      totalClaims: 1,
      mode: 0 as const,
      currency: "USD" as const,
    };

    expect(() => encodeNoteLink(payload, "javascript:alert(1)//")).toThrow(NoteLinkError);
    expect(() => encodeNoteLink(payload, "data:text/html,<script>alert(1)</script>")).toThrow(
      NoteLinkError,
    );
    expect(() => encodeNoteLink(payload, "//evil.example/claim")).toThrow(NoteLinkError);

    const relativeLink = encodeNoteLink(payload, "/claim/");
    expect(relativeLink.startsWith("/claim/#v=1&")).toBe(true);
    expect(decodeNoteLink(relativeLink).secret).toBe(sampleSecret);

    expect(() => encodeNoteLink({ ...payload, memo: "bad\x00memo" })).toThrow(NoteLinkError);
    expect(() => encodeNoteLink({ ...payload, memo: "bad\x1bmemo" })).toThrow(NoteLinkError);

    const valid = encodeNoteLink(payload);
    expect(() => decodeNoteLink(`${valid}hello%00world`)).toThrow(NoteLinkError);
    expect(() => decodeNoteLink(`${valid}hello%1bworld`)).toThrow(NoteLinkError);
  });
});
