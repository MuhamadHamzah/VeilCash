"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, ShieldCheck } from "lucide-react";
import { BackToHomeLink } from "../../components/BackToHomeLink";
import { BanknoteCard } from "../../components/BanknoteCard";
import { ComplianceReceiptCard } from "../../components/ComplianceReceiptCard";
import { WalletBar, type ConnectedWallet } from "../../components/WalletBar";
import { BlurFade, GoldSpotlightCard } from "../../components/ui/motion-primitives";
import {
  claimCashNote,
  inspectNote,
  type ClaimResult,
  type NoteStatus,
} from "../../lib/notes";
import { ensureFunded, ensureUsdcTrustline, loadSession } from "../../lib/session";
import { STELLAR_EXPERT_TESTNET_URL } from "../../lib/stellar/constants";
import type { VaultSigner } from "../../lib/stellar/vault";
import { frToHex } from "../../lib/zk/field";
import {
  decodeNoteLink,
  hasSensitiveNoteQueryParams,
  type DecodedNotePayload,
} from "../../lib/zk/note-link";

export default function ClaimNotePage() {
  const [noteInput, setNoteInput] = useState("");
  const [decodedNote, setDecodedNote] = useState<DecodedNotePayload | null>(null);
  const [noteStatus, setNoteStatus] = useState<NoteStatus | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState("");

  const [selectedSlot, setSelectedSlot] = useState("0");
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [balanceTick, setBalanceTick] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState("");
  const [result, setResult] = useState<ClaimResult | null>(null);

  const runInspect = useCallback(async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDecodedNote(null);
      setNoteStatus(null);
      setInspectError("");
      return;
    }

    setInspectError("");
    setNoteStatus(null);
    setResult(null);
    setClaimError("");

    let decoded: DecodedNotePayload;
    try {
      decoded = decodeNoteLink(trimmed);
      setDecodedNote(decoded);
    } catch (err) {
      setDecodedNote(null);
      setInspectError(err instanceof Error ? err.message : "Invalid VeilCash note link.");
      return;
    }

    setInspecting(true);
    try {
      const status = await inspectNote(trimmed);
      setNoteStatus(status);
      if (status.nextClaimIndex !== null) {
        setSelectedSlot(String(status.nextClaimIndex));
      }
    } catch (err) {
      setInspectError(err instanceof Error ? err.message : "On-chain verification failed.");
    } finally {
      setInspecting(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const hasSensitiveQuery = hasSensitiveNoteQueryParams(window.location.search);
    const hasHash = window.location.hash.length > 1;
    if (!hasHash && !hasSensitiveQuery) {
      return;
    }
    const fullUrl = window.location.href;
    const timer = window.setTimeout(() => {
      setNoteInput(fullUrl);
      void runInspect(fullUrl);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [runInspect]);

  useEffect(() => {
    const trimmed = noteInput.trim();
    if (!trimmed || !noteStatus?.onChain || noteStatus.remaining <= 0 || claiming) {
      return;
    }
    let active = true;
    const poll = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      inspectNote(trimmed)
        .then((next) => {
          if (!active) return;
          if (
            next.remaining !== noteStatus.remaining ||
            next.onChain !== noteStatus.onChain ||
            next.nextClaimIndex !== noteStatus.nextClaimIndex
          ) {
            setNoteStatus(next);
            if (next.nextClaimIndex !== null) {
              setSelectedSlot(String(next.nextClaimIndex));
            }
          }
        })
        .catch(() => {
          // Ignore transient RPC polling errors
        });
    }, 6000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, [noteInput, noteStatus, claiming]);

  async function handleClaim() {
    setClaimError("");
    if (!noteStatus) {
      setClaimError("Load and verify a valid VeilCash note link first.");
      return;
    }
    if (!wallet) {
      setClaimError("Connect a receiving wallet via Cavos or Passkey Kit first.");
      return;
    }

    const slot = Number.parseInt(selectedSlot, 10);
    if (!Number.isInteger(slot) || slot < 0 || slot >= noteStatus.payload.totalClaims) {
      setClaimError(`Slot index must be between 0 and ${noteStatus.payload.totalClaims - 1}.`);
      return;
    }

    setClaiming(true);
    try {
      let submitter: VaultSigner;
      if (wallet.kind === "seedless") {
        if (wallet.address.startsWith("G")) {
          setStatusMessage("Ensuring receiving account has a Testnet USDC trustline");
          await wallet.session.ensureUsdcTrustline();
        }
        setStatusMessage("Preparing Testnet fee-paying relayer session");
        const relayer = loadSession("relayer");
        await ensureFunded(relayer);
        submitter = relayer;
      } else {
        setStatusMessage("Ensuring receiving account has a Testnet USDC trustline");
        await ensureUsdcTrustline(wallet.session);
        const relayer = loadSession("relayer");
        await ensureFunded(relayer);
        submitter = relayer;
      }

      const claimed = await claimCashNote(
        noteInput.trim(),
        wallet.address,
        submitter,
        (step) => setStatusMessage(step),
        undefined,
        slot,
      );
      setResult(claimed);
      setBalanceTick((n) => n + 1);
      setStatusMessage("USDC settled on Stellar Testnet with zero sender link.");
      await runInspect(noteInput.trim());
    } catch (err) {
      setClaimError(err instanceof Error ? err.message : "Claim failed.");
      setStatusMessage("");
    } finally {
      setClaiming(false);
    }
  }

  const activePayload = noteStatus?.payload ?? decodedNote;
  const badgeLabel = inspecting
    ? "Checking Stellar Testnet…"
    : inspectError
      ? "Commitment mismatch / check failed"
      : !noteStatus
        ? "Decoded from link fragment"
        : !noteStatus.onChain
          ? "Not deposited on Testnet"
          : noteStatus.remaining > 0
            ? `Unclaimed on Testnet (${noteStatus.remaining}/${noteStatus.payload.totalClaims})`
            : "Already claimed";

  const badgeOk = Boolean(noteStatus?.onChain && noteStatus.remaining > 0);

  return (
    <section className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <BlurFade>
        <div className="max-w-2xl">
          <BackToHomeLink />
          <h1
            className="text-balance text-3xl font-medium tracking-tight text-[var(--vc-text-primary)] sm:text-4xl"
            style={{ fontFamily: "var(--font-display), Georgia, serif" }}
          >
            <span className="vc-metallic-text">Claim cash note</span>
          </h1>
          <p className="mt-2 text-pretty text-sm text-[var(--vc-text-secondary)]">
            Open a VeilCash link or paste its URL fragment below. Your browser builds a BN254
            Groth16 proof and submits it through an unlinked relayer so sender and receiver stay
            disconnected on StellarExpert.
          </p>
        </div>
      </BlurFade>

      <div className="mt-8 space-y-6">
        <BlurFade delay={0.08}>
        <GoldSpotlightCard className="rounded-2xl p-5 sm:p-6">
          <label
            htmlFor="vc-manual-note-input"
            className="block text-xs font-medium text-[var(--vc-text-secondary)]"
          >
            VeilCash claim link or #v=1&… fragment
          </label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
            <input
              id="vc-manual-note-input"
              data-testid="manual-note-input"
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="https://veilcash.pro/claim/#v=1&s=..."
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
            />
            <button
              type="button"
              onClick={() => runInspect(noteInput)}
              disabled={inspecting}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] px-4 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-border-hairline)] disabled:opacity-50"
            >
              {inspecting ? "Checking…" : "Inspect note"}
            </button>
          </div>

          {inspectError ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--vc-negative)]/30 bg-[var(--vc-negative)]/5 p-3 text-xs text-[var(--vc-negative)]"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <span>{inspectError}</span>
            </div>
          ) : null}

          {activePayload ? (
            <div className="mt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono text-[var(--vc-text-muted)]">
                  Leaf #{activePayload.leafIndex}
                </span>
                <span
                  className={`rounded px-2.5 py-1 font-medium ${
                    badgeOk
                      ? "bg-[var(--vc-accent-wash)] text-[var(--vc-accent-ink)]"
                      : inspecting || !noteStatus
                        ? "bg-[var(--vc-bg-raised)] text-[var(--vc-text-secondary)]"
                        : "bg-[var(--vc-negative)]/10 text-[var(--vc-negative)]"
                  }`}
                >
                  {badgeLabel}
                </span>
              </div>

              <BanknoteCard
                amountStroops={activePayload.amountPerClaimStroops}
                totalClaims={activePayload.totalClaims}
                mode={activePayload.mode}
                currency={activePayload.currency}
                localAmount={activePayload.localAmount}
                commitmentHex={frToHex(activePayload.commitment)}
                memo={activePayload.memo}
                escrowId={activePayload.escrowId}
                claimLink={noteInput.trim()}
                depositTxHash={noteStatus?.depositTxHash}
                isPreview={!badgeOk}
              />

              {activePayload.mode === 1 ? (
                <div className="max-w-xs">
                  <label
                    htmlFor="vc-claim-index-input"
                    className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                  >
                    Claim slot index (0 to {activePayload.totalClaims - 1})
                  </label>
                  <input
                    id="vc-claim-index-input"
                    data-testid="claim-index-input"
                    type="number"
                    min={0}
                    max={activePayload.totalClaims - 1}
                    value={selectedSlot}
                    onChange={(e) => setSelectedSlot(e.target.value)}
                    className="mt-1 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-sm tabular-nums text-[var(--vc-text-primary)]"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </GoldSpotlightCard>
        </BlurFade>

        <WalletBar
          wallet={wallet}
          onChange={setWallet}
          defaultSessionRole="receiver"
          purpose="receiver"
          refreshTrigger={balanceTick}
          onStatusMessage={setStatusMessage}
        />

        <div className="space-y-3 rounded-2xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-5 sm:p-6">
          <div aria-live="polite" className="min-h-5 text-xs text-[var(--vc-text-secondary)]">
            {statusMessage ? (
              <span className="inline-flex items-center gap-1.5">
                {result ? (
                  <CheckCircle2 className="size-4 text-[var(--vc-positive)]" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <ShieldCheck className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                )}
                {statusMessage}
              </span>
            ) : null}
          </div>

          {claimError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-[var(--vc-negative)]/30 bg-[var(--vc-negative)]/5 p-3 text-xs text-[var(--vc-negative)]"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
              <span>{claimError}</span>
            </div>
          ) : null}

          <button
            type="button"
            data-testid="claim-submit-btn"
            onClick={handleClaim}
            disabled={claiming || !noteStatus || !noteStatus.onChain || noteStatus.remaining === 0}
            className="vc-gold-cta inline-flex min-h-11 w-full items-center justify-center rounded-lg px-5 text-sm font-semibold disabled:opacity-50"
          >
            {claiming ? "Generating ZK proof & settling…" : "Generate ZK proof & claim USDC"}
          </button>

          {result ? (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-[var(--vc-text-secondary)]">
              <span>Settled claim slot #{result.claimIndex} with nullifier marked spent on-chain.</span>
              <a
                href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${result.claimTxHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-[var(--vc-accent-ink)] hover:underline"
              >
                Verify on StellarExpert
                <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              </a>
            </div>
          ) : null}
        </div>

        {result ? <ComplianceReceiptCard receipt={result.receipt} /> : null}
      </div>
    </section>
  );
}
