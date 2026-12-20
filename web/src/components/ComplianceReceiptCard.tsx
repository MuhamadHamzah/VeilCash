"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Copy, Download, ExternalLink, Printer, ShieldCheck } from "lucide-react";
import type { ComplianceReceipt } from "../lib/compliance/receipt";
import { STELLAR_EXPERT_TESTNET_URL } from "../lib/stellar/constants";
import { GoldBorderBeam } from "./ui/motion-primitives";

export interface ComplianceReceiptCardProps {
  receipt: ComplianceReceipt;
}

export function ComplianceReceiptCard({ receipt }: ComplianceReceiptCardProps) {
  const [copied, setCopied] = useState(false);
  const jsonText = JSON.stringify(receipt, null, 2);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = jsonText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  function handleDownload() {
    const blob = new Blob([jsonText], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `veilcash-receipt-${receipt.nullifierHash.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <article
      data-testid="compliance-receipt-card"
      data-print-note="true"
      className="relative overflow-hidden space-y-4 rounded-2xl border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] p-5 sm:p-6"
    >
      <GoldBorderBeam duration={10} />
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--vc-border-hairline)] pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded bg-[var(--vc-accent-wash)] px-2.5 py-1 text-xs font-medium text-[var(--vc-accent-ink)]">
            <ShieldCheck className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
            Selective disclosure compliance receipt
          </div>
          <p
            className="mt-2 text-2xl font-medium tabular-nums text-[var(--vc-text-primary)]"
            style={{ fontFamily: "var(--font-display), Georgia, serif" }}
          >
            {receipt.amountUsdc} USDC settled
          </p>
          {receipt.localAmount ? (
            <p className="mt-0.5 font-mono text-xs tabular-nums text-[var(--vc-text-secondary)]">
              Reference value: {receipt.localAmount} {receipt.localCurrency}
            </p>
          ) : null}
        </div>
        <div className="text-right font-mono text-xs text-[var(--vc-text-muted)]">
          <p>Schema v{receipt.version}</p>
          <p className="mt-0.5">{receipt.network}</p>
        </div>
      </div>

      <dl className="grid gap-3 text-xs sm:grid-cols-2">
        <div className="rounded-lg bg-[var(--vc-bg-raised)] p-3">
          <dt className="text-[var(--vc-text-muted)]">Recipient address</dt>
          <dd className="mt-1 break-all font-mono text-[var(--vc-text-primary)]">
            {receipt.recipient}
          </dd>
        </div>
        <div className="rounded-lg bg-[var(--vc-bg-raised)] p-3">
          <dt className="text-[var(--vc-text-muted)]">Claim mode & slot</dt>
          <dd className="mt-1 font-mono text-[var(--vc-text-primary)]">
            {receipt.mode === 1 ? `Multi-claim drop (slot ${receipt.claimIndex} / ${receipt.totalClaims})` : "1-on-1 private voucher"}
          </dd>
        </div>
        <div className="rounded-lg bg-[var(--vc-bg-raised)] p-3 sm:col-span-2">
          <dt className="text-[var(--vc-text-muted)]">Nullifier hash (prevents double-claim)</dt>
          <dd className="mt-1 break-all font-mono text-[var(--vc-text-primary)]">
            {receipt.nullifierHash}
          </dd>
        </div>
        <div className="rounded-lg bg-[var(--vc-bg-raised)] p-3 sm:col-span-2">
          <dt className="text-[var(--vc-text-muted)]">Viewing tag (selective disclosure Poseidon(secret, 999))</dt>
          <dd className="mt-1 break-all font-mono text-[var(--vc-text-primary)]">
            {receipt.viewingTag}
          </dd>
        </div>
        <div className="rounded-lg bg-[var(--vc-bg-raised)] p-3 sm:col-span-2">
          <dt className="text-[var(--vc-text-muted)]">Note commitment</dt>
          <dd className="mt-1 break-all font-mono text-[var(--vc-text-primary)]">
            {receipt.noteCommitment}
          </dd>
        </div>
        <div className="rounded-lg bg-[var(--vc-bg-raised)] p-3 sm:col-span-2">
          <dt className="text-[var(--vc-text-muted)]">Merkle root verified on-chain</dt>
          <dd className="mt-1 break-all font-mono text-[var(--vc-text-primary)]">
            {receipt.merkleRoot}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--vc-border-hairline)] pt-4 text-xs">
        <p className="text-[var(--vc-text-secondary)]">
          Zero sender address recorded in this receipt or in the on-chain ClaimEvent.
        </p>
        {receipt.claimTxHash ? (
          <a
            href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${receipt.claimTxHash}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono text-[var(--vc-accent-ink)] hover:underline"
          >
            StellarExpert claim tx
            <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </a>
        ) : null}
      </div>

      <div data-print-hide="true" className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleCopy}
          className="vc-gold-cta inline-flex min-h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold"
        >
          {copied ? (
            <>
              <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
              Copied JSON
            </>
          ) : (
            <>
              <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
              Copy JSON
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)]"
        >
          <Download className="size-4 text-[var(--vc-text-secondary)]" strokeWidth={1.5} aria-hidden="true" />
          Download JSON
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)]"
        >
          <Printer className="size-4 text-[var(--vc-text-secondary)]" strokeWidth={1.5} aria-hidden="true" />
          Print certificate
        </button>
        <Link
          href="/verify/"
          prefetch={false}
          className="inline-flex min-h-11 items-center rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] px-3.5 text-sm font-medium text-[var(--vc-accent-ink)] transition-colors duration-150 hover:border-[var(--vc-border-strong)]"
        >
          Verify receipt
        </Link>
      </div>
    </article>
  );
}
