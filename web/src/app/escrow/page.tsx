"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, Search, ShieldCheck } from "lucide-react";
import { BackToHomeLink } from "../../components/BackToHomeLink";
import { WalletBar, type ConnectedWallet } from "../../components/WalletBar";
import { BlurFade, GoldSpotlightCard } from "../../components/ui/motion-primitives";
import { TESTNET_DEPLOYMENT } from "../../lib/deployments";
import { VeilCashEscrowClient } from "../../lib/escrow/trustless-work";
import { stroopsToUsdc, usdcToStroops } from "../../lib/notes";
import { STELLAR_EXPERT_TESTNET_URL, TRUSTLESS_WORK_API_KEY } from "../../lib/stellar/constants";
import type { VaultSigner } from "../../lib/stellar/vault";

export default function EscrowPage() {
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [balanceTick, setBalanceTick] = useState(0);
  const [escrowId, setEscrowId] = useState("");
  const [approver, setApprover] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setEscrowId((prev) => prev || `vc-escrow-${Date.now().toString(36)}`);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  const [recipient, setRecipient] = useState("");
  const [amountInput, setAmountInput] = useState("1.00");
  const [milestoneTitle, setMilestoneTitle] = useState("Deliver verified milestone");
  const [deliveryStatus, setDeliveryStatus] = useState("delivered");

  const [lookupId, setLookupId] = useState(TESTNET_DEPLOYMENT.demoEscrowIdLabel || "");
  const [escrowState, setEscrowState] = useState<Record<string, unknown> | null>(null);
  const [lastTxHash, setLastTxHash] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const client = new VeilCashEscrowClient();
  const mode = client.getMode();

  function getSigner(): VaultSigner {
    if (!wallet) throw new Error("Connect a wallet before submitting escrow transactions.");
    if (wallet.kind === "session") return wallet.session;
    return {
      address: wallet.address,
      signXdr: (x) => wallet.session.signXdr(x),
    };
  }

  async function runInspect(idToCheck?: string) {
    const id = (idToCheck ?? lookupId).trim();
    if (!id) {
      setError("Enter an escrow ID to inspect.");
      return;
    }
    setBusy("lookup");
    setError("");
    setStatusMessage(`Querying escrow state for ${id}`);
    try {
      const data = await client.getEscrow(id);
      if (!data) {
        setEscrowState(null);
        setError(`No escrow found on-chain for "${id}".`);
        setStatusMessage("");
      } else {
        setEscrowState(data);
        setStatusMessage("Escrow state loaded from Stellar Testnet.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Escrow lookup failed.");
      setStatusMessage("");
    } finally {
      setBusy(null);
    }
  }

  async function handleInit() {
    setBusy("init");
    setError("");
    setLastTxHash("");
    try {
      const signer = getSigner();
      const amountStroops = usdcToStroops(amountInput);
      if (amountStroops <= 0n) throw new Error("Escrow amount must be greater than zero.");
      if (!milestoneTitle.trim()) throw new Error("Enter a milestone title.");
      const cleanId = escrowId.trim();
      if (!cleanId) throw new Error("Enter an escrow ID.");

      setStatusMessage("Initializing milestone escrow on Stellar Testnet");
      const rec = await client.initializeEscrow(signer, {
        escrowId: cleanId,
        creator: signer.address,
        approver: approver.trim() || signer.address,
        recipient: recipient.trim() || signer.address,
        amountStroops,
        milestoneTitle: milestoneTitle.trim(),
      });
      setLastTxHash(rec.txHash ?? "");
      setLookupId(cleanId);
      setBalanceTick((n) => n + 1);
      setStatusMessage("Escrow initialized.");
      await runInspect(cleanId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Initialize failed.");
      setStatusMessage("");
    } finally {
      setBusy(null);
    }
  }

  async function handleLifecycle(action: "fund" | "status" | "approve" | "release") {
    setBusy(action);
    setError("");
    setLastTxHash("");
    const id = (escrowId || lookupId).trim();
    if (!id) {
      setError("Enter an escrow ID.");
      setBusy(null);
      return;
    }
    try {
      const signer = getSigner();
      let res: { txHash: string };
      if (action === "fund") {
        setStatusMessage("Funding escrow with Testnet USDC");
        res = await client.fundEscrow(signer, id, usdcToStroops(amountInput));
      } else if (action === "status") {
        setStatusMessage("Updating milestone status");
        res = await client.changeMilestoneStatus(signer, id, deliveryStatus.trim() || "delivered");
      } else if (action === "approve") {
        setStatusMessage("Approving milestone completion");
        res = await client.approveMilestone(signer, id);
      } else {
        setStatusMessage("Releasing escrowed USDC");
        res = await client.releaseFunds(signer, id);
      }
      setLastTxHash(res.txHash);
      setBalanceTick((n) => n + 1);
      setStatusMessage(`Escrow ${action} confirmed on Stellar Testnet.`);
      await runInspect(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Escrow ${action} failed.`);
      setStatusMessage("");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <BlurFade>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <BackToHomeLink />
            <h1
              className="text-balance text-3xl font-medium tracking-tight text-[var(--vc-text-primary)] sm:text-4xl"
              style={{ fontFamily: "var(--font-display), Georgia, serif" }}
            >
              <span className="vc-metallic-text">Escrow milestones</span>
            </h1>
            <p className="mt-2 text-pretty text-sm text-[var(--vc-text-secondary)]">
              Manage standalone single-release milestone escrows on veilcash_escrow and bind
              escrow IDs into VeilCash note and audit metadata via cryptographic escrowTag commitments.
              {TRUSTLESS_WORK_API_KEY
                ? " Connected to the Trustless Work Dev API."
                : " Using the direct veilcash_escrow Soroban contract on Stellar Testnet."}
            </p>
          </div>
          <span className="rounded-full border border-[var(--vc-border-strong)] bg-[var(--vc-accent-wash)] px-3 py-1 font-mono text-xs text-[var(--vc-accent-ink)]">
            Mode: {mode}
          </span>
        </div>
      </BlurFade>

      <div className="mt-8 space-y-6">
        <WalletBar
          wallet={wallet}
          onChange={(next) => {
            setWallet(next);
            if (next) {
              if (!approver) setApprover(next.address);
              if (!recipient) setRecipient(next.address);
            }
          }}
          showUsdcFaucet
          defaultSessionRole="sender"
          purpose="escrow"
          refreshTrigger={balanceTick}
          onStatusMessage={setStatusMessage}
        />

        <div className="grid gap-6 lg:grid-cols-12">
          <BlurFade delay={0.06} className="lg:col-span-7">
          <GoldSpotlightCard className="h-full space-y-4 rounded-2xl p-5 sm:p-6">
            <h2 className="text-base font-medium text-[var(--vc-text-primary)]">
              Initialize & manage milestone escrow
            </h2>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="vc-escrow-id-input"
                  className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                >
                  Escrow ID
                </label>
                <input
                  id="vc-escrow-id-input"
                  type="text"
                  value={escrowId}
                  onChange={(e) => setEscrowId(e.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
                />
              </div>

              <div>
                <label
                  htmlFor="vc-escrow-amount-input"
                  className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                >
                  Amount (USDC)
                </label>
                <input
                  id="vc-escrow-amount-input"
                  data-testid="escrow-amount-input"
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-sm tabular-nums text-[var(--vc-text-primary)]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="vc-escrow-title-input"
                className="block text-xs font-medium text-[var(--vc-text-secondary)]"
              >
                Milestone title
              </label>
              <input
                id="vc-escrow-title-input"
                data-testid="escrow-milestone-title"
                type="text"
                value={milestoneTitle}
                onChange={(e) => setMilestoneTitle(e.target.value)}
                className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 text-sm text-[var(--vc-text-primary)]"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="vc-escrow-approver"
                  className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                >
                  Approver address (defaults to wallet)
                </label>
                <input
                  id="vc-escrow-approver"
                  type="text"
                  value={approver}
                  onChange={(e) => setApprover(e.target.value)}
                  placeholder="G..."
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
                />
              </div>
              <div>
                <label
                  htmlFor="vc-escrow-recipient"
                  className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                >
                  Service provider address
                </label>
                <input
                  id="vc-escrow-recipient"
                  type="text"
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder="G..."
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                data-testid="escrow-init-btn"
                onClick={handleInit}
                disabled={busy !== null}
                className="vc-gold-cta inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold disabled:opacity-50"
              >
                {busy === "init" ? "Initializing…" : "Initialize escrow"}
              </button>
              <button
                type="button"
                onClick={() => handleLifecycle("fund")}
                disabled={busy !== null}
                className="inline-flex min-h-11 items-center rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] hover:bg-[var(--vc-border-hairline)] disabled:opacity-50"
              >
                Fund USDC
              </button>
              <button
                type="button"
                onClick={() => handleLifecycle("status")}
                disabled={busy !== null}
                className="inline-flex min-h-11 items-center rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] hover:bg-[var(--vc-bg-raised)] disabled:opacity-50"
              >
                Mark delivered
              </button>
              <button
                type="button"
                data-testid="escrow-approve-btn"
                onClick={() => handleLifecycle("approve")}
                disabled={busy !== null}
                className="inline-flex min-h-11 items-center rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] hover:bg-[var(--vc-bg-raised)] disabled:opacity-50"
              >
                Approve milestone
              </button>
              <button
                type="button"
                data-testid="escrow-release-btn"
                onClick={() => handleLifecycle("release")}
                disabled={busy !== null}
                className="inline-flex min-h-11 items-center rounded-lg border border-[var(--vc-accent)] bg-[var(--vc-accent-wash)] px-3.5 text-sm font-medium text-[var(--vc-accent-ink)] hover:opacity-90 disabled:opacity-50"
              >
                Release funds
              </button>
            </div>

            <input
              type="hidden"
              value={deliveryStatus}
              onChange={(e) => setDeliveryStatus(e.target.value)}
            />

            {error ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[var(--vc-negative)]/30 bg-[var(--vc-negative)]/5 p-3 text-xs text-[var(--vc-negative)]"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            <div aria-live="polite" className="min-h-5 text-xs text-[var(--vc-text-secondary)]">
              {statusMessage ? (
                <span className="inline-flex items-center gap-1.5">
                  {lastTxHash ? (
                    <CheckCircle2 className="size-4 text-[var(--vc-positive)]" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                  )}
                  {statusMessage}
                </span>
              ) : null}
            </div>

            {lastTxHash ? (
              <a
                href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${lastTxHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-xs text-[var(--vc-accent-ink)] hover:underline"
              >
                View transaction on StellarExpert
                <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              </a>
            ) : null}
          </GoldSpotlightCard>
          </BlurFade>

          <BlurFade delay={0.14} className="lg:col-span-5">
          <GoldSpotlightCard className="h-full space-y-4 rounded-2xl p-5 sm:p-6">
            <h2 className="text-base font-medium text-[var(--vc-text-primary)]">
              On-chain escrow inspector
            </h2>
            <div className="flex gap-2">
              <label htmlFor="vc-lookup-escrow" className="sr-only">
                Lookup escrow ID
              </label>
              <input
                id="vc-lookup-escrow"
                type="text"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
                placeholder="Enter escrow ID…"
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
              />
              <button
                type="button"
                onClick={() => runInspect()}
                disabled={busy !== null}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] hover:bg-[var(--vc-border-hairline)] disabled:opacity-50"
              >
                <Search className="size-4" strokeWidth={1.5} aria-hidden="true" />
                Inspect
              </button>
            </div>

            {TESTNET_DEPLOYMENT.demoEscrowIdLabel ? (
              <button
                type="button"
                onClick={() => {
                  setLookupId(TESTNET_DEPLOYMENT.demoEscrowIdLabel);
                  runInspect(TESTNET_DEPLOYMENT.demoEscrowIdLabel);
                }}
                className="text-xs font-medium text-[var(--vc-accent-ink)] hover:underline"
              >
                Load verified Testnet escrow ({TESTNET_DEPLOYMENT.demoEscrowIdLabel})
              </button>
            ) : null}

            {escrowState ? (
              <dl className="space-y-2 rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-4 text-xs">
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--vc-text-muted)]">Title</dt>
                  <dd className="text-right font-medium text-[var(--vc-text-primary)]">
                    {String(escrowState.milestone_title ?? escrowState.title ?? "-")}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--vc-text-muted)]">Amount</dt>
                  <dd className="font-mono tabular-nums text-[var(--vc-text-primary)]">
                    {escrowState.amount !== undefined
                      ? `${stroopsToUsdc(BigInt(String(escrowState.amount)), 2)} USDC`
                      : "-"}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--vc-text-muted)]">Status</dt>
                  <dd className="font-mono text-[var(--vc-text-primary)]">
                    {String(escrowState.status || "initialized")}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-[var(--vc-text-muted)]">Funded / Approved / Released</dt>
                  <dd className="font-mono text-[var(--vc-text-primary)]">
                    {String(Boolean(escrowState.funded))} / {String(Boolean(escrowState.approved))} /{" "}
                    {String(Boolean(escrowState.released))}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-[var(--vc-text-muted)]">
                Enter an escrow ID to fetch live status from the Soroban contract.
              </p>
            )}

            {client.contractId ? (
              <div className="border-t border-[var(--vc-border-hairline)] pt-3 text-xs">
                <a
                  href={`${STELLAR_EXPERT_TESTNET_URL}/contract/${client.contractId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[var(--vc-accent-ink)] hover:underline"
                >
                  veilcash_escrow on StellarExpert
                  <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                </a>
              </div>
            ) : null}
          </GoldSpotlightCard>
          </BlurFade>
        </div>
      </div>
    </section>
  );
}
