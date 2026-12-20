"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, ArrowUpRight, Check, Copy } from "lucide-react";
import { TESTNET_DEPLOYMENT } from "../lib/deployments";
import {
  REFLECTOR_TESTNET_FOREX_CONTRACT,
  STELLAR_EXPERT_TESTNET_URL,
  TESTNET_USDC_SAC_ID,
  VEILCASH_ESCROW_CONTRACT_ID,
  VEILCASH_VAULT_CONTRACT_ID,
} from "../lib/stellar/constants";
import { VeilCashLogo } from "./VeilCashLogo";

const APP_LINKS = [
  { href: "/", label: "Home" },
  { href: "/create/", label: "Create note" },
  { href: "/claim/", label: "Claim note" },
  { href: "/escrow/", label: "Escrow" },
  { href: "/verify/", label: "Verify receipt" },
] as const;

const PROTOCOL_LINKS = [
  {
    href: `${STELLAR_EXPERT_TESTNET_URL}/contract/${VEILCASH_VAULT_CONTRACT_ID}`,
    label: "Soroban Vault",
  },
  {
    href: `${STELLAR_EXPERT_TESTNET_URL}/contract/${VEILCASH_ESCROW_CONTRACT_ID}`,
    label: "Escrow Contract",
  },
  {
    href: `${STELLAR_EXPERT_TESTNET_URL}/contract/${TESTNET_USDC_SAC_ID}`,
    label: "Testnet USDC SAC",
  },
  {
    href: `${STELLAR_EXPERT_TESTNET_URL}/contract/${REFLECTOR_TESTNET_FOREX_CONTRACT}`,
    label: "Reflector Oracle",
  },
] as const;

function truncateId(id: string): string {
  if (id.length <= 12) return id;
  return `${id.slice(0, 6)}...${id.slice(-4)}`;
}

export function Footer() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const maskGradRef = useRef<SVGRadialGradientElement | null>(null);

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
      }, 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  function handleWordmarkPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    const svg = svgRef.current;
    const grad = maskGradRef.current;
    if (!svg || !grad) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = ((e.clientX - rect.left) / rect.width) * 100;
    const cy = ((e.clientY - rect.top) / rect.height) * 100;
    grad.setAttribute("cx", `${cx.toFixed(1)}%`);
    grad.setAttribute("cy", `${cy.toFixed(1)}%`);
    grad.setAttribute("r", "24%");
  }

  function handleWordmarkPointerLeave() {
    const grad = maskGradRef.current;
    if (!grad) return;
    grad.setAttribute("r", "0%");
  }

  function handleBackToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const verificationContracts = [
    { key: "vault", label: "Vault", id: VEILCASH_VAULT_CONTRACT_ID },
    { key: "escrow", label: "Escrow", id: VEILCASH_ESCROW_CONTRACT_ID },
  ] as const;

  return (
    <footer
      data-print-hide="true"
      className="relative mt-20 w-full overflow-hidden bg-[#050505]"
    >
      {/* Top specular gold hairline beam */}
      <div
        aria-hidden="true"
        className="h-px w-full bg-gradient-to-r from-transparent via-[#e6c277]/35 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-1/2 h-px w-48 -translate-x-1/2 bg-gradient-to-r from-transparent via-[#f6e2ae]/75 to-transparent"
      />

      {/* Atmospheric radial champagne wash */}
      <div
        aria-hidden="true"
        style={{
          background:
            "radial-gradient(ellipse 65% 45% at 50% 0%, rgba(230, 194, 119, 0.08), transparent 70%)",
        }}
        className="pointer-events-none absolute inset-x-0 top-0 h-64"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-48 w-[420px] -translate-x-1/2 rounded-full bg-[#e6c277]/[0.05] blur-3xl"
      />

      {/* Main grid */}
      <div className="relative mx-auto max-w-6xl px-4 pt-14 pb-6 sm:px-6">
        <div className="grid gap-10 lg:grid-cols-12">
          {/* Brand column */}
          <div className="lg:col-span-5">
            <Link
              href="/"
              prefetch={false}
              className="inline-flex items-center transition-opacity duration-150 hover:opacity-90"
            >
              <VeilCashLogo size={34} showWordmark />
            </Link>

            <p className="mt-4 max-w-sm text-sm leading-relaxed text-[var(--vc-text-secondary)]">
              Zero-knowledge USDC bearer notes and milestone-gated escrows on Stellar Soroban.
              Private settlement without seed phrases or sender links.
            </p>

            <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-[#e6c277]/18 bg-[#0c0b09] px-3 py-1.5 font-mono text-xs text-[var(--vc-text-secondary)]">
              <span className="relative flex size-1.5 shrink-0">
                <span className="vc-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400/75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" />
              </span>
              <span>Stellar Testnet · BN254 Groth16 Live</span>
            </div>
          </div>

          {/* Navigation columns */}
          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-7">
            <div>
              <h2 className="mb-3 font-mono text-[11px] font-medium tracking-[0.18em] text-[#e6c277]/80 uppercase">
                App
              </h2>
              <ul className="space-y-2.5 text-sm">
                {APP_LINKS.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      prefetch={false}
                      className="text-[var(--vc-text-secondary)] transition-colors duration-150 hover:text-[#e6c277]"
                    >
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="mb-3 font-mono text-[11px] font-medium tracking-[0.18em] text-[#e6c277]/80 uppercase">
                Protocol
              </h2>
              <ul className="space-y-2.5 text-sm">
                {PROTOCOL_LINKS.map((item) => (
                  <li key={item.href}>
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group inline-flex items-center gap-1 text-[var(--vc-text-secondary)] transition-colors duration-150 hover:text-[#e6c277]"
                    >
                      <span>{item.label}</span>
                      <ArrowUpRight
                        className="size-3.5 text-[var(--vc-text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#e6c277]"
                        strokeWidth={1.6}
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            <div className="col-span-2 sm:col-span-1">
              <h2 className="mb-3 font-mono text-[11px] font-medium tracking-[0.18em] text-[#e6c277]/80 uppercase">
                Verification
              </h2>
              <ul className="space-y-2.5 text-sm">
                {TESTNET_DEPLOYMENT.demoDepositTxHash ? (
                  <li>
                    <a
                      href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${TESTNET_DEPLOYMENT.demoDepositTxHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group inline-flex items-center gap-1 text-[var(--vc-text-secondary)] transition-colors duration-150 hover:text-[#e6c277]"
                    >
                      <span>Deposit proof tx</span>
                      <ArrowUpRight
                        className="size-3.5 text-[var(--vc-text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#e6c277]"
                        strokeWidth={1.6}
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ) : null}

                {TESTNET_DEPLOYMENT.demoClaimTxHash ? (
                  <li>
                    <a
                      href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${TESTNET_DEPLOYMENT.demoClaimTxHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group inline-flex items-center gap-1 text-[var(--vc-text-secondary)] transition-colors duration-150 hover:text-[#e6c277]"
                    >
                      <span>ZK claim proof tx</span>
                      <ArrowUpRight
                        className="size-3.5 text-[var(--vc-text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#e6c277]"
                        strokeWidth={1.6}
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ) : null}

                <li>
                  <a
                    href="/circuits/verification_key.json"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group inline-flex items-center gap-1 text-[var(--vc-text-secondary)] transition-colors duration-150 hover:text-[#e6c277]"
                  >
                    <span>Circuit VK JSON</span>
                    <ArrowUpRight
                      className="size-3.5 text-[var(--vc-text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#e6c277]"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                  </a>
                </li>

                <li>
                  <button
                    type="button"
                    onClick={handleBackToTop}
                    className="group inline-flex items-center gap-1 text-[var(--vc-text-secondary)] transition-colors duration-150 hover:text-[#e6c277]"
                  >
                    <span>Back to top</span>
                    <ArrowUp
                      className="size-3.5 text-[var(--vc-text-muted)] transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:text-[#e6c277]"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>

        {/* Bottom contract & spec meta bar */}
        <div className="mt-12 flex flex-col gap-4 border-t border-[#e6c277]/12 pt-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-[var(--vc-text-muted)]">
            <span className="text-[var(--vc-text-secondary)]">veilcash.pro</span>
            <span aria-hidden="true">·</span>
            <span>BN254 Groth16 · Poseidon Depth-16 · Soroban</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {verificationContracts.map((item) => {
              const isCopied = copiedKey === item.key;
              return (
                <div
                  key={item.key}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#e6c277]/16 bg-[#0c0b09] py-1 pr-1.5 pl-2.5 font-mono text-[11px] text-[var(--vc-text-secondary)]"
                >
                  <span className="text-[var(--vc-text-muted)]">{item.label}</span>
                  <span className="tabular-nums text-[var(--vc-text-primary)]">
                    {truncateId(item.id)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(item.key, item.id)}
                    aria-label={isCopied ? `${item.label} contract copied` : `Copy ${item.label} contract ID`}
                    className="inline-flex size-6 items-center justify-center rounded-full border border-transparent text-[var(--vc-text-muted)] transition-colors duration-150 hover:border-[#e6c277]/25 hover:bg-[#e6c277]/10 hover:text-[#e6c277]"
                  >
                    {isCopied ? (
                      <Check className="size-3 text-emerald-400" strokeWidth={2} aria-hidden="true" />
                    ) : (
                      <Copy className="size-3" strokeWidth={1.7} aria-hidden="true" />
                    )}
                  </button>
                  <a
                    href={`${STELLAR_EXPERT_TESTNET_URL}/contract/${item.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${item.label} contract on StellarExpert`}
                    className="inline-flex size-6 items-center justify-center rounded-full border border-transparent text-[var(--vc-text-muted)] transition-colors duration-150 hover:border-[#e6c277]/25 hover:bg-[#e6c277]/10 hover:text-[#e6c277]"
                  >
                    <ArrowUpRight className="size-3" strokeWidth={1.7} aria-hidden="true" />
                  </a>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Signature centerpiece: interactive cursor-lit architectural VEILCASH wordmark */}
      <div className="relative mx-auto mt-6 -mb-3 w-full max-w-6xl overflow-hidden px-2 select-none sm:-mb-5 sm:px-6 md:-mb-7">
        <svg
          ref={svgRef}
          viewBox="0 0 1200 185"
          preserveAspectRatio="xMidYMid meet"
          aria-hidden="true"
          onPointerMove={handleWordmarkPointerMove}
          onPointerEnter={handleWordmarkPointerMove}
          onPointerLeave={handleWordmarkPointerLeave}
          className="block h-auto w-full cursor-default"
        >
          <defs>
            <linearGradient id="vc-footer-ghost-fill" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#e6c277" stopOpacity="0.11" />
              <stop offset="72%" stopColor="#e6c277" stopOpacity="0.03" />
              <stop offset="100%" stopColor="#e6c277" stopOpacity="0" />
            </linearGradient>

            <linearGradient id="vc-footer-gold-stroke" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#8c6d31" />
              <stop offset="32%" stopColor="#e6c277" />
              <stop offset="52%" stopColor="#fff3cc" />
              <stop offset="78%" stopColor="#e6c277" />
              <stop offset="100%" stopColor="#c89f4e" />
            </linearGradient>

            <linearGradient id="vc-footer-reveal-fill" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#e6c277" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#e6c277" stopOpacity="0.02" />
            </linearGradient>

            <radialGradient
              ref={maskGradRef}
              id="vc-footer-reveal-grad"
              gradientUnits="userSpaceOnUse"
              cx="50%"
              cy="50%"
              r="0%"
            >
              <stop offset="0%" stopColor="white" />
              <stop offset="100%" stopColor="black" />
            </radialGradient>

            <mask id="vc-footer-reveal-mask">
              <rect x="0" y="0" width="1200" height="185" fill="url(#vc-footer-reveal-grad)" />
            </mask>
          </defs>

          {/* Layer 1: static ghost architectural outline */}
          <text
            x="50%"
            y="82%"
            textAnchor="middle"
            fill="url(#vc-footer-ghost-fill)"
            stroke="rgba(230, 194, 119, 0.16)"
            strokeWidth="1"
            style={{
              fontFamily: "var(--font-sans), system-ui, sans-serif",
              fontSize: "162px",
              fontWeight: 600,
              letterSpacing: "0.1em",
            }}
          >
            VEILCASH
          </text>

          {/* Layer 2: cursor-lit metallic champagne gold reveal */}
          <text
            x="50%"
            y="82%"
            textAnchor="middle"
            mask="url(#vc-footer-reveal-mask)"
            fill="url(#vc-footer-reveal-fill)"
            stroke="url(#vc-footer-gold-stroke)"
            strokeWidth="1.6"
            style={{
              fontFamily: "var(--font-sans), system-ui, sans-serif",
              fontSize: "162px",
              fontWeight: 600,
              letterSpacing: "0.1em",
            }}
          >
            VEILCASH
          </text>
        </svg>
      </div>
    </footer>
  );
}
