"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { Mouse } from "lucide-react";
import { LogoMint, VEILCASH_COIN_SVG } from "./ui/logo-mint";
import { AmbientGoldBeams, BlurFade } from "./ui/motion-primitives";

const METALS = [
  {
    name: "Gold",
    color: "#e6c277",
    swatch: "linear-gradient(145deg,#fff1bc,#ba8435)",
  },
  {
    name: "Silver",
    color: "#d5dde5",
    swatch: "linear-gradient(145deg,#f9fcff,#a6b0bd)",
  },
  {
    name: "Copper",
    color: "#d08c73",
    swatch: "linear-gradient(145deg,#ffc4a5,#a45c42)",
  },
  {
    name: "Titanium",
    color: "#3c4656",
    swatch: "linear-gradient(145deg,#65768a,#202733)",
  },
] as const;

export function HeroCoinShowcase() {
  const [color, setColor] = useState<string>(METALS[0].color);
  const [autoRotate, setAutoRotate] = useState(true);

  return (
    <section className="relative overflow-x-clip border-b border-[var(--vc-border-hairline)] bg-[var(--vc-bg-page)]">
      <AmbientGoldBeams />

      <div className="relative z-10 mx-auto grid min-h-[min(calc(100svh-4rem),780px)] max-w-6xl items-center gap-8 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:gap-4 lg:py-10">
        <div className="relative z-10 space-y-6 lg:col-span-6">
          <BlurFade delay={0.04} yOffset={8}>
            <p className="inline-flex items-center gap-2.5 rounded-full border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-3 py-1 font-mono text-xs text-[var(--vc-accent)]">
              <span className="relative inline-flex size-2 shrink-0" aria-hidden="true">
                <span className="vc-pulse-ring absolute inline-flex h-full w-full rounded-full bg-[var(--vc-accent)]" />
                <span className="relative inline-flex size-2 rounded-full bg-[var(--vc-accent)]" />
              </span>
              Stellar Testnet · Soroban BN254 Groth16
            </p>
          </BlurFade>

          <h1
            className="text-balance font-medium tracking-tight leading-[1.06]"
            style={{
              fontFamily: "var(--font-display), Georgia, serif",
              fontSize: "clamp(42px, 5.5vw, 76px)",
            }}
          >
            <BlurFade delay={0.1} yOffset={14}>
              <span className="vc-metallic-text block pb-1">Zero-knowledge</span>
            </BlurFade>
            <BlurFade delay={0.18} yOffset={14}>
              <span className="vc-metallic-text block pb-1">cash. Minted</span>
            </BlurFade>
            <BlurFade delay={0.26} yOffset={14}>
              <span className="vc-metallic-text block pb-1">on Stellar.</span>
            </BlurFade>
          </h1>

          <BlurFade delay={0.32} yOffset={10}>
            <p className="max-w-md text-pretty text-base leading-relaxed text-[var(--vc-text-secondary)]">
              Deposit USDC into a Soroban Groth16 vault, share a claim link or printable banknote
              QR, and settle privately to a seedless wallet without linking sender and receiver
              on-chain.
            </p>
          </BlurFade>

          <BlurFade delay={0.38} yOffset={10}>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/create/"
                prefetch={false}
                className="vc-gold-cta inline-flex min-h-11 items-center justify-center rounded-lg px-6 text-sm font-semibold"
              >
                Create cash note
              </Link>
              <Link
                href="/claim/"
                prefetch={false}
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)]"
              >
                Claim note
              </Link>
              <Link
                href="/verify/"
                prefetch={false}
                className="inline-flex min-h-11 items-center justify-center px-3 text-sm font-medium text-[var(--vc-accent-ink)] hover:underline"
              >
                Verify receipt
              </Link>
            </div>
          </BlurFade>

          <BlurFade delay={0.44} yOffset={8}>
            <div className="max-w-sm space-y-4 border-t border-[var(--vc-border-hairline)] pt-5">
              <div>
                <span className="block text-xs font-medium text-[var(--vc-text-secondary)]">
                  Coin finish
                </span>
                <div
                  className="mt-2 flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="Coin material finish"
                >
                  {METALS.map((m) => {
                    const active = color === m.color;
                    return (
                      <button
                        key={m.name}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setColor(m.color)}
                        className={`relative inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs transition-colors duration-150 ${
                          active
                            ? "text-[var(--vc-text-primary)]"
                            : "text-[var(--vc-text-secondary)] hover:text-[var(--vc-text-primary)]"
                        }`}
                      >
                        {active ? (
                          <motion.span
                            layoutId="vc-metal-pill"
                            aria-hidden="true"
                            transition={{ type: "spring", stiffness: 380, damping: 32 }}
                            className="absolute inset-0 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)]"
                          />
                        ) : null}
                        <span
                          aria-hidden="true"
                          className="relative z-10 inline-block size-3 shrink-0 rounded-full ring-1 ring-white/25"
                          style={{ background: m.swatch }}
                        />
                        <span className="relative z-10">{m.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-[var(--vc-border-hairline)] pt-3">
                <span className="text-xs text-[var(--vc-text-secondary)]">Auto-rotate coin</span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Auto-rotate coin"
                  aria-checked={autoRotate}
                  onClick={() => setAutoRotate((v) => !v)}
                  className={`flex h-6 w-10 items-center rounded-full border p-0.5 transition-colors duration-200 ${
                    autoRotate
                      ? "border-[var(--vc-accent)] bg-[var(--vc-accent)]"
                      : "border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)]"
                  }`}
                >
                  <span
                    className={`block size-4 rounded-full transition-transform duration-200 ${
                      autoRotate
                        ? "translate-x-4 bg-[#090806]"
                        : "translate-x-0 bg-[var(--vc-text-secondary)]"
                    }`}
                  />
                </button>
              </div>
            </div>
          </BlurFade>
        </div>

        <BlurFade delay={0.16} duration={0.7} yOffset={16} className="relative flex flex-col items-center justify-center lg:col-span-6">
          <div className="relative w-full max-w-[520px] lg:max-w-[560px]">
            <LogoMint
              logoSvg={VEILCASH_COIN_SVG}
              color={color}
              speed={autoRotate ? 0.65 : 0}
              background="transparent"
              label="VeilCash 3D metallic gold coin"
            />
          </div>
          <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-[var(--vc-text-muted)]">
            <Mouse className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
            Drag to rotate · Click for pulse
          </p>
        </BlurFade>
      </div>
    </section>
  );
}
