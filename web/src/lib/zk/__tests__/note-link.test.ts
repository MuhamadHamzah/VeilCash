import { describe, expect, it } from "vitest";
import {
  BN254_FR_MODULUS,
  NoteLinkError,
  SUPPORTED_CURRENCIES,
  decodeNoteLink,
  encodeNoteLink,
  hasSensitiveNoteQueryParams,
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

  it("rejects secret/note params in URL query string even when a valid # fragment is present", () => {
    const sHex = sampleSecret.toString(16).padStart(64, "0");
    const valid = encodeNoteLink({
      secret: sampleSecret,
      commitment: sampleCommitment,
      leafIndex: 2,
      amountPerClaimStroops: 10_000_000n,
      totalClaims: 1,
      mode: 0,
      currency: "USD",
    });
    const hash = new URL(valid).hash;

    const mixedUrls = [
      `https://veilcash.pro/claim?s=${sHex}${hash}`,
      `https://veilcash.pro/claim?secret=${sHex}${hash}`,
      `https://veilcash.pro/claim?v=1${hash}`,
      `https://veilcash.pro/claim?note=abc${hash}`,
    ];

    for (const url of mixedUrls) {
      let caught: unknown;
      try {
        decodeNoteLink(url);
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(NoteLinkError);
      expect((caught as NoteLinkError).code).toBe("MISSING_FRAGMENT");
      expect((caught as NoteLinkError).message).toMatch(/query string|fragment/i);
    }
  });

  it("decodes #note= compatibility fragments (base64url JSON, base64url params, encoded params) and rejects malformed ones", () => {
    const sHex = sampleSecret.toString(16).padStart(64, "0");
    const cHex = sampleCommitment.toString(16).padStart(64, "0");

    // 1. Base64url JSON (long keys)
    const jsonPayload = JSON.stringify({
      version: 1,
      secret: sHex,
      commitment: cHex,
      leafIndex: 4,
      amountStroops: "50000000",
      totalClaims: 1,
      mode: "voucher",
      currency: "EUR",
      localAmount: "4.60",
      escrowId: "vc-escrow-1",
      memo: "Invoice 7",
    });
    const b64Json = Buffer.from(jsonPayload, "utf8").toString("base64url");
    const decodedJson = decodeNoteLink(`https://veilcash.pro/claim/#note=${b64Json}`);
    expect(decodedJson.secret).toBe(sampleSecret);
    expect(decodedJson.commitment).toBe(sampleCommitment);
    expect(decodedJson.leafIndex).toBe(4);
    expect(decodedJson.amountPerClaimStroops).toBe(50_000_000n);
    expect(decodedJson.mode).toBe(0);
    expect(decodedJson.currency).toBe("EUR");
    expect(decodedJson.escrowId).toBe("vc-escrow-1");

    // 2. Base64url URLSearchParams
    const rawParams = `v=1&s=${sHex}&c=${cHex}&i=5&a=20000000&n=2&m=drop&cur=IDR&val=32000&esc=&memo=Hi`;
    const b64Params = Buffer.from(rawParams, "utf8").toString("base64url");
    const decodedB64Params = decodeNoteLink(`https://veilcash.pro/claim/#note=${b64Params}`);
    expect(decodedB64Params.mode).toBe(1);
    expect(decodedB64Params.totalClaims).toBe(2);
    expect(decodedB64Params.currency).toBe("IDR");

    // 3. encodeURIComponent URLSearchParams
    const encodedParams = encodeURIComponent(rawParams);
    const decodedEncParams = decodeNoteLink(`https://veilcash.pro/claim/#note=${encodedParams}`);
    expect(decodedEncParams.leafIndex).toBe(5);
    expect(decodedEncParams.amountPerClaimStroops).toBe(20_000_000n);

    // 4. Rejects 64-bit overflow and malformed #note=
    const over64Json = Buffer.from(
      JSON.stringify({
        version: 1,
        secret: sHex,
        commitment: cHex,
        leafIndex: 0,
        amountStroops: (1n << 64n).toString(),
        totalClaims: 1,
        mode: "voucher",
        currency: "USD",
      }),
      "utf8",
    ).toString("base64url");
    expect(() => decodeNoteLink(`https://veilcash.pro/claim/#note=${over64Json}`)).toThrow(
      NoteLinkError,
    );
    expect(() => decodeNoteLink("https://veilcash.pro/claim/#note=not-valid-base64!!!")).toThrow(
      NoteLinkError,
    );
  });

  it("detects case-insensitive and percent-encoded query-string secret leaks via hasSensitiveNoteQueryParams and decodeNoteLink", () => {
    const sHex = sampleSecret.toString(16).padStart(64, "0");
    const valid = encodeNoteLink({
      secret: sampleSecret,
      commitment: sampleCommitment,
      leafIndex: 2,
      amountPerClaimStroops: 10_000_000n,
      totalClaims: 1,
      mode: 0,
      currency: "USD",
    });
    const hash = new URL(valid).hash;

    expect(hasSensitiveNoteQueryParams("?S=abc")).toBe(true);
    expect(hasSensitiveNoteQueryParams("?SECRET=abc")).toBe(true);
    expect(hasSensitiveNoteQueryParams("?NOTE=1")).toBe(true);
    expect(hasSensitiveNoteQueryParams("?V=1")).toBe(true);
    expect(hasSensitiveNoteQueryParams("?%53=abc")).toBe(true);
    expect(hasSensitiveNoteQueryParams("?v=2&utm_source=qr")).toBe(false);
    expect(hasSensitiveNoteQueryParams("")).toBe(false);

    const caseLeakUrls = [
      `https://veilcash.pro/claim/?S=${sHex}${hash}`,
      `https://veilcash.pro/claim/?SECRET=${sHex}${hash}`,
      `https://veilcash.pro/claim/?NOTE=1${hash}`,
      `https://veilcash.pro/claim/?V=1${hash}`,
      `https://veilcash.pro/claim/?%53=${sHex}${hash}`,
      `https://veilcash.pro/claim/?S=${sHex}`,
      `https://veilcash.pro/claim/?%53=${sHex}`,
    ];

    for (const leakUrl of caseLeakUrls) {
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

  it("preserves encoded ampersands in unencoded and encoded #note= compatibility fragments", () => {
    const sHex = sampleSecret.toString(16).padStart(64, "0");
    const cHex = sampleCommitment.toString(16).padStart(64, "0");
    const rawParams = `v=1&s=${sHex}&c=${cHex}&i=0&a=10000000&n=1&m=0&cur=USD&memo=A%26B`;

    const unencodedNote = decodeNoteLink(`https://veilcash.pro/claim/#note=${rawParams}`);
    expect(unencodedNote.memo).toBe("A&B");

    const encodedNote = decodeNoteLink(
      `https://veilcash.pro/claim/#note=${encodeURIComponent(rawParams)}`,
    );
    expect(encodedNote.memo).toBe("A&B");
  });
});
