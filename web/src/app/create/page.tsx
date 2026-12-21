"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { AlertCircle, CheckCircle2, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { BackToHomeLink } from "../../components/BackToHomeLink";
import { BanknoteCard } from "../../components/BanknoteCard";
import { WalletBar, type ConnectedWallet } from "../../components/WalletBar";
import { BlurFade } from "../../components/ui/motion-primitives";
import {
  MAX_AMOUNT_PER_CLAIM_STROOPS,
  MAX_TOTAL_AMOUNT_STROOPS,
  createCashNote,
  stroopsToUsdc,
  usdcToStroops,
  type CreatedNote,
} from "../../lib/notes";
import {
  fetchReflectorQuote,
  formatLocalCurrencyValue,
  type OracleQuote,
} from "../../lib/reflector/oracle";
import type { VaultSigner } from "../../lib/stellar/vault";
import { frToHex } from "../../lib/zk/field";
import {
  MAX_MEMO_LENGTH,
  MAX_TOTAL_CLAIMS,
  SUPPORTED_CURRENCIES,
  type NoteMode,
  type SupportedCurrency,
} from "../../lib/zk/note-link";

export default function CreateNotePage() {
  const [mode, setMode] = useState<NoteMode>(0);
  const [amountInput, setAmountInput] = useState("1.00");
  const [totalClaimsInput, setTotalClaimsInput] = useState("3");
  const [currency, setCurrency] = useState<SupportedCurrency>("EUR");
  const [reflectorLock, setReflectorLock] = useState(true);
  const [quote, setQuote] = useState<OracleQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);

  const [escrowEnabled, setEscrowEnabled] = useState(false);
  const [escrowId, setEscrowId] = useState("");
  const [milestoneTitle, setMilestoneTitle] = useState("");

  const [memo, setMemo] = useState("");
  const [wallet, setWallet] = useState<ConnectedWallet | null>(null);
  const [balanceTick, setBalanceTick] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");
  const [created, setCreated] = useState<CreatedNote | null>(null);

  const totalClaims = mode === 0 ? 1 : Number.parseInt(totalClaimsInput, 10) || 2;

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (active) setQuoteLoading(true);
    }, 0);
    fetchReflectorQuote(currency)
      .then((q) => {
        if (active) setQuote(q);
      })
      .catch(() => {
        if (active) setQuote(null);
      })
      .finally(() => {
        window.clearTimeout(timer);
        if (active) setQuoteLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [currency]);

  function handleToggleEscrow(checked: boolean) {
    setEscrowEnabled(checked);
    if (checked && !escrowId) {
      setEscrowId(`vc-escrow-${Date.now().toString(36)}`);
    }
  }

  let parsedAmountStroops = 0n;
  let amountError = "";
  try {
    if (amountInput.trim() === "") {
      amountError = "Enter a USDC amount.";
    } else {
      parsedAmountStroops = usdcToStroops(amountInput);
      if (parsedAmountStroops <= 0n) {
        amountError = "Amount must be greater than zero.";
      } else if (parsedAmountStroops > MAX_AMOUNT_PER_CLAIM_STROOPS) {
        amountError = "Amount per claim exceeds the 64-bit maximum stroops limit.";
      }
    }
  } catch (err) {
    amountError = err instanceof Error ? err.message : "Invalid USDC amount.";
  }

  let claimsError = "";
  if (mode === 1) {
    const n = Number(totalClaimsInput);
    if (!Number.isInteger(n) || n < 2 || n > MAX_TOTAL_CLAIMS) {
      claimsError = `Enter an integer between 2 and ${MAX_TOTAL_CLAIMS}.`;
    }
  }

  const perClaimNumber = Number(parsedAmountStroops) / 1e7;
  const totalStroops = parsedAmountStroops * BigInt(Math.max(1, totalClaims));
  if (!amountError && totalStroops > MAX_TOTAL_AMOUNT_STROOPS) {
    amountError = "Total deposit exceeds Soroban i128 maximum limit.";
  }
  const localAmountStr =
    reflectorLock && quote && perClaimNumber > 0
      ? formatLocalCurrencyValue(perClaimNumber, quote)
      : "";

  async function refreshQuote() {
    setQuoteLoading(true);
    try {
      const q = await fetchReflectorQuote(currency);
      setQuote(q);
    } finally {
      setQuoteLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    setCreated(null);

    if (amountError) {
      setFormError(amountError);
      return;
    }
    if (claimsError) {
      setFormError(claimsError);
      return;
    }
    if (memo.length > MAX_MEMO_LENGTH) {
      setFormError(`Memo cannot exceed ${MAX_MEMO_LENGTH} characters.`);
      return;
    }
    const cleanEscrowId = escrowEnabled ? escrowId.trim() : "";
    if (escrowEnabled && !/^[A-Za-z0-9_-]{1,128}$/.test(cleanEscrowId)) {
      setFormError("Escrow ID must be alphanumeric, hyphen, or underscore (1-128 characters).");
      return;
    }
    if (!wallet) {
      setFormError("Connect a Testnet wallet (or click Quick Testnet wallet + 10 USDC) before minting.");
      return;
    }

    setSubmitting(true);
    try {
      let signer: VaultSigner;
      if (wallet.kind === "session") {
        signer = wallet.session;
      } else {
        signer = {
          address: wallet.address,
          signXdr: (xdrStr) => wallet.session.signXdr(xdrStr),
        };
      }

      const result = await createCashNote(
        signer,
        {
          amountPerClaimUsdc: amountInput.trim(),
          totalClaims: mode === 0 ? 1 : Number(totalClaimsInput),
          currency,
          localAmount: localAmountStr,
          escrowId: cleanEscrowId,
          memo: memo.trim(),
        },
        (step) => setStatusMessage(step),
      );
      setCreated(result);
      setBalanceTick((n) => n + 1);
      setStatusMessage("Bearer note minted on Stellar Testnet.");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to create cash note.");
      setStatusMessage("");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <BlurFade>
        <div className="max-w-2xl">
          <BackToHomeLink />
          <h1
            className="text-balance text-3xl font-medium tracking-tight text-[var(--vc-text-primary)] sm:text-4xl"
            style={{ fontFamily: "var(--font-display), Georgia, serif" }}
          >
            <span className="vc-metallic-text">Create cash note</span>
          </h1>
          <p className="mt-2 text-pretty text-sm text-[var(--vc-text-secondary)]">
            Deposit USDC into the Soroban BN254 Groth16 vault to mint a 1-on-1 private voucher or a
            multi-claim drop link. The spending secret stays strictly in the URL fragment.
          </p>
        </div>
      </BlurFade>

      <div className="mt-8 grid gap-8 lg:grid-cols-12">
        <form onSubmit={handleSubmit} className="space-y-6 lg:col-span-6" noValidate>
          <WalletBar
            wallet={wallet}
            onChange={setWallet}
            showUsdcFaucet
            defaultSessionRole="sender"
            purpose="sender"
            refreshTrigger={balanceTick}
            onStatusMessage={setStatusMessage}
          />

          <div className="space-y-5 rounded-2xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-5 sm:p-6">
            {/* Mode switch */}
            <fieldset>
              <legend className="text-xs font-medium text-[var(--vc-text-secondary)]">
                Note distribution mode
              </legend>
              <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-1">
                <button
                  type="button"
                  data-testid="mode-voucher"
                  aria-pressed={mode === 0}
                  onClick={() => setMode(0)}
                  className={`relative min-h-11 rounded-lg px-3 text-sm font-medium transition-colors duration-150 ${
                    mode === 0
                      ? "text-[var(--vc-accent-ink)]"
                      : "text-[var(--vc-text-secondary)] hover:text-[var(--vc-text-primary)]"
                  }`}
                >
                  {mode === 0 ? (
                    <motion.span
                      layoutId="vc-create-mode"
                      aria-hidden="true"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-accent-wash)]"
                    />
                  ) : null}
                  <span className="relative z-10">1-on-1 voucher</span>
                </button>
                <button
                  type="button"
                  data-testid="mode-drop"
                  aria-pressed={mode === 1}
                  onClick={() => setMode(1)}
                  className={`relative min-h-11 rounded-lg px-3 text-sm font-medium transition-colors duration-150 ${
                    mode === 1
                      ? "text-[var(--vc-accent-ink)]"
                      : "text-[var(--vc-text-secondary)] hover:text-[var(--vc-text-primary)]"
                  }`}
                >
                  {mode === 1 ? (
                    <motion.span
                      layoutId="vc-create-mode"
                      aria-hidden="true"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      className="absolute inset-0 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-accent-wash)]"
                    />
                  ) : null}
                  <span className="relative z-10">Multi-claim drop</span>
                </button>
              </div>
            </fieldset>

            {/* Amount */}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="vc-amount-input"
                  className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                >
                  Amount per claim (USDC)
                </label>
                <input
                  id="vc-amount-input"
                  data-testid="amount-input"
                  type="text"
                  inputMode="decimal"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  aria-invalid={Boolean(amountError)}
                  aria-describedby="vc-amount-help"
                  placeholder="1.00"
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-sm tabular-nums text-[var(--vc-text-primary)]"
                />
                <p
                  id="vc-amount-help"
                  className={`mt-1 text-xs ${amountError ? "text-[var(--vc-negative)]" : "text-[var(--vc-text-muted)]"}`}
                >
                  {amountError || `Total deposit: ${stroopsToUsdc(totalStroops, 2)} USDC`}
                </p>
              </div>

              {mode === 1 ? (
                <div>
                  <label
                    htmlFor="vc-total-claims-input"
                    className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                  >
                    Total claim slots (2-100)
                  </label>
                  <input
                    id="vc-total-claims-input"
                    data-testid="total-claims-input"
                    type="number"
                    min={2}
                    max={MAX_TOTAL_CLAIMS}
                    step={1}
                    value={totalClaimsInput}
                    onChange={(e) => setTotalClaimsInput(e.target.value)}
                    aria-invalid={Boolean(claimsError)}
                    aria-describedby="vc-claims-help"
                    className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-sm tabular-nums text-[var(--vc-text-primary)]"
                  />
                  <p
                    id="vc-claims-help"
                    className={`mt-1 text-xs ${claimsError ? "text-[var(--vc-negative)]" : "text-[var(--vc-text-muted)]"}`}
                  >
                    {claimsError || "Each slot derives its own nullifier."}
                  </p>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="vc-currency-select"
                    className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                  >
                    Local currency reference ({currency})
                  </label>
                  <select
                    id="vc-currency-select"
                    data-testid="currency-select"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                    className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 text-sm text-[var(--vc-text-primary)]"
                  >
                    {SUPPORTED_CURRENCIES.map((cur) => (
                      <option key={cur} value={cur}>
                        {cur}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {mode === 1 ? (
              <div>
                <label
                  htmlFor="vc-currency-select-drop"
                  className="block text-xs font-medium text-[var(--vc-text-secondary)]"
                >
                  Local currency reference ({currency} · Reflector SEP-40)
                </label>
                <select
                  id="vc-currency-select-drop"
                  data-testid="currency-select"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as SupportedCurrency)}
                  className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 text-sm text-[var(--vc-text-primary)]"
                >
                  {SUPPORTED_CURRENCIES.map((cur) => (
                    <option key={cur} value={cur}>
                      {cur}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {/* Reflector live quote box */}
            <div className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--vc-text-primary)]">
                  <input
                    type="checkbox"
                    data-testid="reflector-lock-toggle"
                    checked={reflectorLock}
                    onChange={(e) => setReflectorLock(e.target.checked)}
                    className="size-4 accent-[var(--vc-accent)]"
                  />
                  Include Reflector FX value reference
                </label>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-[var(--vc-bg-surface)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--vc-text-primary)]">
                    {currency} reference
                  </span>
                  <button
                    type="button"
                    onClick={refreshQuote}
                    disabled={quoteLoading}
                    aria-label="Refresh Reflector FX quote"
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-[var(--vc-text-secondary)] hover:bg-[var(--vc-bg-surface)]"
                  >
                    <RefreshCw className={`size-3.5 ${quoteLoading ? "animate-spin" : ""}`} strokeWidth={1.5} aria-hidden="true" />
                    Refresh
                  </button>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
                <span className="text-[var(--vc-text-primary)]">
                  {quoteLoading
                    ? `Querying Reflector ${currency}/USD…`
                    : quote
                      ? `1 USDC ≈ ${quote.unitsPerUsd.toFixed(currency === "IDR" || currency === "CLP" ? 0 : 4)} ${currency}`
                      : `Reference unavailable for ${currency}`}
                </span>
                {quote ? (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] ${
                      quote.network === "testnet"
                        ? "bg-[var(--vc-accent-wash)] text-[var(--vc-accent-ink)]"
                        : "bg-[var(--vc-bg-surface)] text-[var(--vc-warning)]"
                    }`}
                  >
                    {quote.network === "testnet"
                      ? "Reflector Testnet Forex"
                      : quote.network === "mainnet"
                        ? "Reflector Mainnet Forex"
                        : "Fallback FX rate"}
                  </span>
                ) : null}
              </div>
            </div>

            {/* Trustless Work escrow toggle */}
            <div className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--vc-text-primary)]">
                  <input
                    type="checkbox"
                    data-testid="escrow-toggle"
                    checked={escrowEnabled}
                    onChange={(e) => handleToggleEscrow(e.target.checked)}
                    className="size-4 accent-[var(--vc-accent)]"
                  />
                  Bind Trustless Work / Soroban escrow tag (ZK audit binding)
                </label>
                <Link
                  href="/escrow/"
                  prefetch={false}
                  className="text-xs font-medium text-[var(--vc-accent-ink)] hover:underline"
                >
                  Manage escrows
                </Link>
              </div>
              {escrowEnabled ? (
                <div className="mt-3 space-y-3 border-t border-[var(--vc-border-hairline)] pt-3">
                  <div>
                    <label
                      htmlFor="vc-escrow-id"
                      className="block text-xs text-[var(--vc-text-secondary)]"
                    >
                      Escrow ID (hashed into ZK escrowTag for cryptographic note & audit binding)
                    </label>
                    <input
                      id="vc-escrow-id"
                      type="text"
                      value={escrowId}
                      onChange={(e) => setEscrowId(e.target.value)}
                      placeholder="vc-escrow-001"
                      className="mt-1 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="vc-escrow-title"
                      className="block text-xs text-[var(--vc-text-secondary)]"
                    >
                      Milestone title (optional note)
                    </label>
                    <input
                      id="vc-escrow-title"
                      data-testid="escrow-milestone-title"
                      type="text"
                      value={milestoneTitle}
                      onChange={(e) => setMilestoneTitle(e.target.value)}
                      placeholder="Design handoff delivered"
                      className="mt-1 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 text-xs text-[var(--vc-text-primary)]"
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {/* Memo */}
            <div>
              <label
                htmlFor="vc-memo-input"
                className="block text-xs font-medium text-[var(--vc-text-secondary)]"
              >
                Optional memo (kept private inside URL fragment)
              </label>
              <input
                id="vc-memo-input"
                data-testid="memo-input"
                type="text"
                maxLength={MAX_MEMO_LENGTH}
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="Thank you for the invoice"
                className="mt-1.5 min-h-11 w-full rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-page)] px-3 text-sm text-[var(--vc-text-primary)]"
              />
              <p className="mt-1 text-right font-mono text-[11px] tabular-nums text-[var(--vc-text-muted)]">
                {memo.length}/{MAX_MEMO_LENGTH}
              </p>
            </div>

            {formError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-[var(--vc-negative)]/30 bg-[var(--vc-negative)]/5 p-3 text-xs text-[var(--vc-negative)]"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span>{formError}</span>
              </div>
            ) : null}

            <div aria-live="polite" className="min-h-5 text-xs text-[var(--vc-text-secondary)]">
              {statusMessage ? (
                <span className="inline-flex items-center gap-1.5">
                  {created ? (
                    <CheckCircle2 className="size-4 text-[var(--vc-positive)]" strokeWidth={1.5} aria-hidden="true" />
                  ) : (
                    <LockKeyhole className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                  )}
                  {statusMessage}
                </span>
              ) : null}
            </div>

            <button
              type="submit"
              data-testid="create-note-submit"
              disabled={submitting}
              className="vc-gold-cta inline-flex min-h-11 w-full items-center justify-center rounded-lg px-5 text-sm font-semibold disabled:opacity-60"
            >
              {submitting ? "Minting note on Soroban…" : "Create cash note"}
            </button>
          </div>
        </form>

        <div className="space-y-4 lg:col-span-6">
          <BanknoteCard
            amountStroops={
              created ? created.payload.amountPerClaimStroops : parsedAmountStroops > 0n ? parsedAmountStroops : 10_000_000n
            }
            totalClaims={created ? created.payload.totalClaims : totalClaims}
            mode={created ? created.payload.mode : mode}
            currency={created ? created.payload.currency : currency}
            localAmount={created ? created.payload.localAmount : localAmountStr}
            commitmentHex={
              created
                ? frToHex(created.payload.commitment)
                : "0000000000000000000000000000000000000000000000000000000000000000"
            }
            memo={created ? created.payload.memo : memo || milestoneTitle}
            escrowId={created ? created.payload.escrowId : escrowEnabled ? escrowId : ""}
            claimLink={created?.link}
            depositTxHash={created?.depositTxHash}
            isPreview={!created}
          />

          <div
            data-print-hide="true"
            className="flex items-start gap-2.5 rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-4 text-xs text-[var(--vc-text-secondary)]"
          >
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
            <p className="text-pretty">
              Only the Poseidon commitment is stored on Stellar Testnet. The bearer secret never
              touches a server or query string; it lives exclusively after <code className="font-mono">#</code> in
              the generated link and QR code.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
