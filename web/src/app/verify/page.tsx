"use client";

import { useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, ShieldCheck } from "lucide-react";
import { BackToHomeLink } from "../../components/BackToHomeLink";
import {
  BlurFade,
  GoldBorderBeam,
  GoldSpotlightCard,
} from "../../components/ui/motion-primitives";
import {
  normalizeExternalReceipt,
  verifyReceiptOffline,
  verifyReceiptOnChain,
  type ReceiptOfflineVerificationResult,
  type ReceiptOnChainVerificationResult,
} from "../../lib/compliance/receipt";
import { TESTNET_DEPLOYMENT } from "../../lib/deployments";
import { STELLAR_EXPERT_TESTNET_URL } from "../../lib/stellar/constants";
import { VeilCashVaultClient } from "../../lib/stellar/vault";
import { computeViewingTag } from "../../lib/zk/prover";

export default function VerifyReceiptPage() {
  const [jsonInput, setJsonInput] = useState("");
  const [disclosedSecret, setDisclosedSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [offlineResult, setOfflineResult] = useState<ReceiptOfflineVerificationResult | null>(null);
  const [onChainResult, setOnChainResult] = useState<ReceiptOnChainVerificationResult | null>(null);
  const [verifiedTxHash, setVerifiedTxHash] = useState("");

  function parseDisclosure(): { secret?: bigint } | undefined {
    const clean = disclosedSecret.trim().replace(/^0x/i, "");
    if (!clean) return undefined;
    if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
      throw new Error("Disclosed secret must be a 64-character hex string.");
    }
    return { secret: BigInt(`0x${clean}`) };
  }

  async function handleVerify(mode: "offline" | "onchain") {
    setError("");
    setOfflineResult(null);
    setOnChainResult(null);
    setVerifiedTxHash("");

    if (!jsonInput.trim()) {
      setError("Paste a ComplianceReceipt JSON payload first.");
      return;
    }

    setBusy(true);
    try {
      let raw: unknown;
      try {
        raw = JSON.parse(jsonInput);
      } catch {
        throw new Error("Invalid JSON syntax.");
      }

      const normalized = normalizeExternalReceipt(raw);
      const disclosure = parseDisclosure();

      if (mode === "offline") {
        const res = await verifyReceiptOffline(normalized, disclosure);
        setOfflineResult(res);
        if (res.valid) setVerifiedTxHash(normalized.claimTxHash);
      } else {
        const res = await verifyReceiptOnChain(normalized, new VeilCashVaultClient(), disclosure);
        setOnChainResult(res);
        setOfflineResult(res.offline);
        if (res.valid) setVerifiedTxHash(normalized.claimTxHash);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadSample() {
    setError("");
    const tag = await computeViewingTag(123456789n);
    const sample = {
      version: 1,
      noteCommitment:
        TESTNET_DEPLOYMENT.demoNoteCommitmentHex ||
        "00a1b2c3d4e5f60718293a4b5c6d7e8f00a1b2c3d4e5f60718293a4b5c6d7e8f",
      nullifierHash:
        TESTNET_DEPLOYMENT.demoNullifierHashHex ||
        "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
      viewingTag: tag.toString(16).padStart(64, "0"),
      merkleRoot:
        TESTNET_DEPLOYMENT.demoMerkleRootHex ||
        "00f0e1d2c3b4a5968778695a4b3c2d1e00f0e1d2c3b4a5968778695a4b3c2d1e",
      amountUsdc: "1.0000000",
      amountStroops: "10000000",
      totalClaims: 1,
      claimIndex: 0,
      localCurrency: "USD",
      localAmount: "1.00",
      mode: 0,
      recipient:
        TESTNET_DEPLOYMENT.demoRecipientPublicKey ||
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      depositTxHash: TESTNET_DEPLOYMENT.demoDepositTxHash || "",
      claimTxHash:
        TESTNET_DEPLOYMENT.demoClaimTxHash ||
        "0000000000000000000000000000000000000000000000000000000000000001",
      escrowId: "",
      network: "testnet",
      contractId: TESTNET_DEPLOYMENT.vaultContractId || "",
      issuedAt: TESTNET_DEPLOYMENT.deployedAt || new Date().toISOString(),
      proofVerified: true,
    };
    setJsonInput(JSON.stringify(sample, null, 2));
  }

  const isOverallValid = onChainResult ? onChainResult.valid : offlineResult?.valid;
  const activeErrors = onChainResult ? onChainResult.errors : offlineResult?.errors ?? [];

  return (
    <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <BlurFade>
        <div className="max-w-2xl">
          <BackToHomeLink />
          <h1
            className="text-balance text-3xl font-medium tracking-tight text-[var(--vc-text-primary)] sm:text-4xl"
            style={{ fontFamily: "var(--font-display), Georgia, serif" }}
          >
            <span className="vc-metallic-text">Verify compliance receipt</span>
          </h1>
          <p className="mt-2 text-pretty text-sm text-[var(--vc-text-secondary)]">
            Validate a VeilCash selective-disclosure JSON receipt offline or against the deployed
            Stellar Testnet Soroban vault. Sender addresses are strictly rejected if present.
          </p>
        </div>
      </BlurFade>

      <BlurFade delay={0.08}>
      <GoldSpotlightCard className="mt-8 rounded-2xl p-5 sm:p-6">
      <div className="space-y-6">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="vc-receipt-json"
              className="block text-xs font-medium text-[var(--vc-text-secondary)]"
            >
              Compliance receipt JSON
            </label>
            <button
              type="button"
              onClick={handleLoadSample}
              className="text-xs font-medium text-[var(--vc-accent-ink)] hover:underline"
            >
              Load verified Testnet receipt
            </button>
          </div>
          <textarea
            id="vc-receipt-json"
            rows={11}
            value={jsonInput}
            onChange={(e) => setJsonInput(e.target.value)}
            placeholder='{"version": 1, "noteCommitment": "...", "nullifierHash": "...", ...}'
            className="mt-1.5 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] p-3 font-mono text-xs text-[var(--vc-text-primary)]"
          />
        </div>

        <div>
          <label
            htmlFor="vc-disclosed-secret"
            className="block text-xs font-medium text-[var(--vc-text-secondary)]"
          >
            Optional disclosed note secret (64-char hex for selective disclosure check)
          </label>
          <input
            id="vc-disclosed-secret"
            type="text"
            value={disclosedSecret}
            onChange={(e) => setDisclosedSecret(e.target.value)}
            placeholder="Optional: proves ownership of viewingTag, nullifierHash, and commitment"
            className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => handleVerify("offline")}
            disabled={busy}
            className="vc-gold-cta inline-flex min-h-11 items-center rounded-lg px-5 text-sm font-semibold disabled:opacity-50"
          >
            {busy ? "Verifying…" : "Verify offline"}
          </button>
          <button
            type="button"
            onClick={() => handleVerify("onchain")}
            disabled={busy}
            className="inline-flex min-h-11 items-center rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] px-5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-border-hairline)] disabled:opacity-50"
          >
            Verify on Stellar Testnet
          </button>
        </div>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-[var(--vc-negative)]/30 bg-[var(--vc-negative)]/5 p-3 text-xs text-[var(--vc-negative)]"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        {offlineResult ? (
          <div
            aria-live="polite"
            className={`relative overflow-hidden space-y-3 rounded-xl border p-4 ${
              isOverallValid
                ? "border-[var(--vc-positive)]/30 bg-[var(--vc-accent-wash)]"
                : "border-[var(--vc-negative)]/30 bg-[var(--vc-negative)]/5"
            }`}
          >
            {isOverallValid ? <GoldBorderBeam duration={9} /> : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 text-sm font-medium ${
                  isOverallValid ? "text-[var(--vc-positive)]" : "text-[var(--vc-negative)]"
                }`}
              >
                {isOverallValid ? (
                  <CheckCircle2 className="size-4" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <AlertCircle className="size-4" strokeWidth={1.5} aria-hidden="true" />
                )}
                {isOverallValid ? "Receipt verified valid" : "Receipt verification failed"}
              </span>
              {verifiedTxHash ? (
                <a
                  href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${verifiedTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-xs text-[var(--vc-accent-ink)] hover:underline"
                >
                  StellarExpert tx
                  <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                </a>
              ) : null}
            </div>

            <dl className="grid gap-2 text-xs sm:grid-cols-2">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="size-3.5 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                <span>Offline schema & field bounds: {offlineResult.valid ? "Valid" : "Failed"}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="size-3.5 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                <span>
                  Selective disclosure: {offlineResult.disclosureVerified ? "Matched secret" : "Not provided"}
                </span>
              </div>
              {onChainResult ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                    <span>On-chain Merkle root: {onChainResult.knownRoot ? "Confirmed" : "Missing"}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                    <span>On-chain nullifier spent: {onChainResult.nullifierUsed ? "Confirmed" : "Not spent"}</span>
                  </div>
                </>
              ) : null}
            </dl>

            {activeErrors.length > 0 ? (
              <ul className="list-disc space-y-1 pl-5 text-xs text-[var(--vc-negative)]">
                {activeErrors.map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
      </GoldSpotlightCard>
      </BlurFade>
    </section>
  );
}
