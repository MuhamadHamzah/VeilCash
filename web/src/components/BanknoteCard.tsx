"use client";

import { useEffect, useId, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  LockKeyhole,
  Printer,
  Send,
  ShieldCheck,
} from "lucide-react";
import QRCode from "qrcode";
import { STELLAR_EXPERT_TESTNET_URL } from "../lib/stellar/constants";
import type { NoteMode, SupportedCurrency } from "../lib/zk/note-link";
import { stroopsToUsdc } from "../lib/notes";
import { VeilCashLogo } from "./VeilCashLogo";
import {
  EncryptedHash,
  GoldBorderBeam,
  TiltBanknoteWrapper,
} from "./ui/motion-primitives";

export interface BanknoteCardProps {
  amountStroops: bigint;
  totalClaims: number;
  mode: NoteMode;
  currency: SupportedCurrency;
  localAmount?: string;
  commitmentHex: string;
  memo?: string;
  escrowId?: string;
  claimLink?: string;
  depositTxHash?: string;
  isPreview?: boolean;
}

export function formatSerialFromHex(hex: string): string {
  const clean = hex.replace(/^0x/i, "").toUpperCase();
  const a = clean.slice(0, 4) || "0000";
  const b = clean.slice(-4) || "0000";
  return `VC-${a}-${b}`;
}

export function BanknoteCard({
  amountStroops,
  totalClaims,
  mode,
  currency,
  localAmount,
  commitmentHex,
  memo,
  escrowId,
  claimLink,
  depositTxHash,
  isPreview = false,
}: BanknoteCardProps) {
  const uid = useId().replace(/:/g, "");
  const guillocheId = `vc-guilloche-${uid}`;
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const amountUsdc = stroopsToUsdc(amountStroops, 2);
  const serial = formatSerialFromHex(commitmentHex);
  const shortCommit =
    commitmentHex.length > 14
      ? `0x${commitmentHex.replace(/^0x/i, "").slice(0, 6)}…${commitmentHex.slice(-4)}`
      : commitmentHex;

  useEffect(() => {
    let active = true;
    const target = claimLink || "https://veilcash.pro/claim/";
    QRCode.toDataURL(target, {
      width: 360,
      margin: 3,
      color: {
        dark: "#E6C277",
        light: "#0B0A08",
      },
      errorCorrectionLevel: "H",
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [claimLink]);

  async function handleCopyLink() {
    if (!claimLink) return;
    try {
      await navigator.clipboard.writeText(claimLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for non-secure or restricted clipboard contexts
      const textarea = document.createElement("textarea");
      textarea.value = claimLink;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "absolute";
      textarea.style.left = "-9999px";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }
  }

  const shareMessage = claimLink
    ? `Claim ${amountUsdc} USDC privately on VeilCash (${mode === 1 ? `${totalClaims}-slot drop` : "1-on-1 voucher"}): ${claimLink}`
    : "";
  const whatsappUrl = claimLink
    ? `https://wa.me/?text=${encodeURIComponent(shareMessage)}`
    : "#";
  const telegramUrl = claimLink
    ? `https://t.me/share/url?url=${encodeURIComponent(claimLink)}&text=${encodeURIComponent(`Claim ${amountUsdc} USDC privately on VeilCash`)}`
    : "#";

  return (
    <div className="space-y-4">
      <TiltBanknoteWrapper>
        <article
          data-testid="banknote-card"
          data-print-note="true"
          className="relative overflow-hidden rounded-2xl border border-[var(--vc-border-strong)] bg-[#0e0d0b] p-5 sm:p-6"
        >
          <GoldBorderBeam duration={8} />
          {/* Engraved gold guilloché pattern */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full text-[#e6c277]"
          style={{ opacity: 0.16 }}
        >
          <defs>
            <pattern
              id={guillocheId}
              width="24"
              height="24"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M0 12 Q6 6 12 12 T24 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="0.6"
              />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${guillocheId})`} />
        </svg>

        <div className="relative rounded-xl border border-[#e6c277]/35 bg-[#0e0d0b]/95 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[var(--vc-text-muted)]">
                <VeilCashLogo size={26} />
                <span className="font-mono tracking-normal text-[#e6c277]/90">{serial}</span>
                <span aria-hidden="true">·</span>
                <span>{isPreview ? "Bearer instrument preview" : "Digital bearer note"}</span>
              </div>
              <p
                className="vc-metallic-text mt-2 text-3xl font-medium tracking-tight tabular-nums sm:text-4xl"
                style={{ fontFamily: "var(--font-display), Georgia, serif" }}
              >
                {amountUsdc} USDC
              </p>
              {localAmount ? (
                <p className="mt-1 font-mono text-xs tabular-nums text-[var(--vc-text-secondary)]">
                  Approx. {localAmount} {currency} via Reflector reference
                </p>
              ) : null}
            </div>

            <div className="flex flex-col items-end gap-2">
              <span className="inline-flex items-center gap-1.5 rounded bg-[var(--vc-accent-wash)] px-2.5 py-1 text-xs font-medium text-[var(--vc-accent-ink)]">
                <LockKeyhole className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                {mode === 1 ? `Multi-claim · ${totalClaims} slots` : "1-on-1 voucher"}
              </span>
              {escrowId ? (
                <span className="inline-flex items-center gap-1 rounded border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] px-2 py-0.5 font-mono text-xs text-[var(--vc-text-primary)]">
                  Escrow {escrowId.slice(0, 14)}
                </span>
              ) : null}
            </div>
          </div>

          <div className="mt-6 flex flex-col gap-5 border-t border-[var(--vc-border-hairline)] pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-3 text-xs">
              <div>
                <p className="text-[var(--vc-text-muted)]">Commitment fingerprint</p>
                <p className="mt-0.5 truncate font-mono text-[var(--vc-text-primary)]">
                  <EncryptedHash text={shortCommit} />
                </p>
              </div>
              <div>
                <p className="text-[var(--vc-text-muted)]">Proof & settlement</p>
                <p className="mt-0.5 font-mono text-[var(--vc-text-primary)]">
                  BN254 Groth16 · Stellar Testnet
                </p>
              </div>
              {memo ? (
                <div>
                  <p className="text-[var(--vc-text-muted)]">Memo</p>
                  <p className="mt-0.5 text-pretty text-[var(--vc-text-primary)]">{memo}</p>
                </div>
              ) : null}
            </div>

            {qrDataUrl ? (
              <div
                data-testid="note-qr"
                className="flex shrink-0 flex-col items-center rounded-xl border border-[#e6c277]/35 bg-[#0b0a08] p-3 shadow-[inset_0_1px_0_rgba(230,194,119,0.12)]"
              >
                <div className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrDataUrl}
                    alt="VeilCash bearer note QR code"
                    className="size-44 rounded-md sm:size-48"
                    style={{ imageRendering: "pixelated" }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-lg bg-[#0b0a08] p-1 ring-1 ring-[#e6c277]/45"
                  >
                    <VeilCashLogo size={34} />
                  </div>
                </div>
                <span className="mt-1.5 font-mono text-[10px] tracking-wide text-[#e6c277]/75">
                  Scan to claim
                </span>
              </div>
            ) : null}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--vc-border-hairline)] pt-4 text-xs text-[var(--vc-text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
              Selective disclosure receipt supported
            </span>
            <span className="font-mono text-[var(--vc-text-muted)]">
              Secret kept in URL # fragment
            </span>
          </div>

          {claimLink ? (
            <div className="mt-4 hidden border-t border-dashed border-[var(--vc-border-strong)] pt-3 print:block">
              <p className="text-[10px] font-medium text-[#111111]">
                Claim URL (treat like physical cash: anyone with this link can claim):
              </p>
              <p className="mt-1 break-all font-mono text-[9px] text-[#111111]">{claimLink}</p>
            </div>
          ) : null}
        </div>
      </article>
      </TiltBanknoteWrapper>

      {claimLink ? (
        <div
          data-print-hide="true"
          className="space-y-3 rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-4"
        >
          <div className="space-y-1.5">
            <label
              htmlFor="vc-claim-link-field"
              className="block text-xs font-medium text-[var(--vc-text-secondary)]"
            >
              Bearer claim link (fragment-only secret never leaves your browser)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="vc-claim-link-field"
                data-testid="claim-link-output"
                type="text"
                readOnly
                value={claimLink}
                onFocus={(e) => e.currentTarget.select()}
                className="min-h-11 min-w-0 flex-1 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] px-3 font-mono text-xs text-[var(--vc-text-primary)]"
              />
              <button
                type="button"
                data-testid="copy-claim-link"
                onClick={handleCopyLink}
                className="vc-gold-cta inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold"
              >
                {copied ? (
                  <>
                    <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
                    Copy link
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)]"
            >
              <Send className="size-4 text-[var(--vc-text-secondary)]" strokeWidth={1.5} aria-hidden="true" />
              WhatsApp
            </a>
            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)]"
            >
              <Send className="size-4 text-[var(--vc-text-secondary)]" strokeWidth={1.5} aria-hidden="true" />
              Telegram
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)]"
            >
              <Printer className="size-4 text-[var(--vc-text-secondary)]" strokeWidth={1.5} aria-hidden="true" />
              Print banknote
            </button>
            {depositTxHash ? (
              <a
                data-testid="deposit-tx-hash"
                href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${depositTxHash}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] px-3.5 font-mono text-xs text-[var(--vc-accent-ink)] transition-colors duration-150 hover:border-[var(--vc-border-strong)]"
              >
                Deposit tx {depositTxHash.slice(0, 6)}…{depositTxHash.slice(-4)}
                <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
