"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AnimatePresence,
  motion,
  useMotionValueEvent,
  useScroll,
} from "framer-motion";
import {
  ArrowDownToLine,
  ArrowUpRight,
  BanknoteArrowUp,
  Home,
  LockKeyhole,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";
import { VeilCashLogo } from "./VeilCashLogo";

const navLinks = [
  {
    href: "/",
    label: "Home",
    mobileLabel: "Home",
    desc: "Overview and Testnet showcase",
    Icon: Home,
  },
  {
    href: "/create/",
    label: "Create",
    mobileLabel: "Create note",
    desc: "Mint 1-on-1 voucher or drop",
    Icon: BanknoteArrowUp,
  },
  {
    href: "/claim/",
    label: "Claim",
    mobileLabel: "Claim note",
    desc: "Redeem privately with ZK proof",
    Icon: ArrowDownToLine,
  },
  {
    href: "/escrow/",
    label: "Escrow",
    mobileLabel: "Escrow",
    desc: "Milestone-bound USDC release",
    Icon: LockKeyhole,
  },
  {
    href: "/verify/",
    label: "Verify",
    mobileLabel: "Verify receipt",
    desc: "Audit compliance receipts",
    Icon: ShieldCheck,
  },
] as const;

function normalizePath(p: string | null): string {
  if (!p) return "/";
  return p.endsWith("/") ? p : `${p}/`;
}

export function NavBar() {
  const pathname = normalizePath(usePathname());
  const [hovered, setHovered] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const navTrackRef = useRef<HTMLDivElement>(null);

  const { scrollY } = useScroll();
  useMotionValueEvent(scrollY, "change", (latest) => {
    const next = latest > 24;
    if (next !== scrolled) {
      setScrolled(next);
    }
  });

  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMobileOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen]);

  function handleNavMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    const el = navTrackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const x = e.clientX - rect.left;
    el.style.setProperty("--nav-spot-x", `${x}px`);
  }

  function handleNavMouseLeave() {
    setHovered(null);
    const el = navTrackRef.current;
    if (!el) return;
    el.style.setProperty("--nav-spot-x", "-160px");
  }

  const ctaHref = pathname === "/create/" ? "/claim/" : "/create/";
  const ctaLabel = pathname === "/create/" ? "Claim note" : "Mint note";

  return (
    <header
      data-print-hide="true"
      className="sticky top-0 z-40 w-full px-3 pt-3 sm:px-6"
    >
      <div
        className={`relative mx-auto transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          scrolled
            ? "max-w-4xl translate-y-1 rounded-full border border-[#e6c277]/24 bg-[#0a0907]/88 shadow-[0_18px_56px_rgba(0,0,0,0.75),0_0_0_1px_rgba(230,194,119,0.08),inset_0_1px_0_rgba(230,194,119,0.16)] backdrop-blur-xl"
            : "max-w-6xl rounded-2xl border border-[#e6c277]/12 bg-[#080706]/68 shadow-[0_10px_34px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(230,194,119,0.1)] backdrop-blur-md"
        }`}
      >
        {/* Top-edge specular champagne gold highlight */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-[#e6c277]/55 to-transparent"
        />

        {/* Desktop 3-zone floating island */}
        <div
          className={`hidden items-center justify-between gap-3 px-4 md:flex ${
            scrolled ? "h-14" : "h-16"
          } transition-[height] duration-300`}
        >
          <Link
            href="/"
            prefetch={false}
            className="group flex shrink-0 items-center rounded-full px-1.5 py-1 transition-transform duration-150 hover:scale-[1.01]"
          >
            <VeilCashLogo size={28} showWordmark />
          </Link>

          <nav aria-label="Primary" className="relative flex items-center justify-center">
            <div
              ref={navTrackRef}
              onMouseMove={handleNavMouseMove}
              onMouseLeave={handleNavMouseLeave}
              style={{
                backgroundImage:
                  "radial-gradient(120px circle at var(--nav-spot-x, -160px) 50%, rgba(230,194,119,0.14), transparent 72%)",
              }}
              className="relative flex items-center gap-0.5 rounded-full border border-[#e6c277]/12 bg-[#110f0c]/85 p-1"
            >
              {navLinks.map((item) => {
                const isActive = pathname === item.href;
                const isHovered = hovered === item.href;
                const Icon = item.Icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    aria-current={isActive ? "page" : undefined}
                    onMouseEnter={() => setHovered(item.href)}
                    className={`relative inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 ${
                      isActive
                        ? "text-[#f7e7be]"
                        : "text-[var(--vc-text-secondary)] hover:text-[var(--vc-text-primary)]"
                    }`}
                  >
                    {isActive ? (
                      <motion.span
                        layoutId="vc-nav-active-pill"
                        aria-hidden="true"
                        transition={{ type: "spring", stiffness: 380, damping: 32 }}
                        className="absolute inset-0 rounded-full border border-[#e6c277]/30 bg-[#e6c277]/[0.12]"
                      >
                        {/* Signature champagne gold tubelight bar + soft halo */}
                        <span className="absolute -top-[5px] left-1/2 h-[3px] w-7 -translate-x-1/2 rounded-full bg-[#e6c277]">
                          <span className="absolute -top-1 -left-1.5 h-4 w-10 rounded-full bg-[#e6c277]/25 blur-md" />
                          <span className="absolute top-0 left-1 h-3 w-5 rounded-full bg-[#e6c277]/35 blur-sm" />
                        </span>
                      </motion.span>
                    ) : null}

                    {!isActive && isHovered ? (
                      <motion.span
                        layoutId="vc-nav-hover"
                        aria-hidden="true"
                        transition={{ type: "spring", stiffness: 420, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-[#e6c277]/[0.06]"
                      />
                    ) : null}

                    <Icon
                      className={`relative z-10 size-3.5 shrink-0 transition-colors duration-150 ${
                        isActive ? "text-[var(--vc-accent)]" : "text-[var(--vc-text-muted)]"
                      }`}
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                    <span className="relative z-10">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </nav>

          <div className="flex shrink-0 items-center gap-2.5">
            <span className="hidden items-center gap-1.5 rounded-full border border-[#e6c277]/14 bg-[#110f0c]/80 px-2.5 py-1 font-mono text-[11px] text-[var(--vc-text-secondary)] lg:inline-flex">
              <span className="relative flex size-1.5">
                <span className="vc-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400/75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" />
              </span>
              Testnet
            </span>

            <span
              aria-hidden="true"
              className="hidden h-4 w-px bg-[#e6c277]/15 lg:block"
            />

            <Link
              href={ctaHref}
              prefetch={false}
              className="vc-gold-cta inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap"
            >
              <span>{ctaLabel}</span>
              <ArrowUpRight className="size-3.5" strokeWidth={2} aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* Mobile compact bar */}
        <div className="flex h-13 items-center justify-between gap-2 px-3 md:hidden">
          <Link
            href="/"
            prefetch={false}
            onClick={() => setMobileOpen(false)}
            className="flex shrink-0 items-center"
          >
            <VeilCashLogo size={26} showWordmark />
          </Link>

          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e6c277]/14 bg-[#110f0c]/80 px-2 py-1 font-mono text-[10px] text-[var(--vc-text-secondary)]">
              <span className="relative flex size-1.5">
                <span className="vc-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400/75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" />
              </span>
              Testnet
            </span>

            <button
              type="button"
              aria-label={mobileOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={mobileOpen}
              aria-controls="vc-mobile-nav-sheet"
              onClick={() => setMobileOpen((prev) => !prev)}
              className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-xl border border-[#e6c277]/20 bg-[#12100c]/90 text-[var(--vc-text-primary)] transition-colors duration-150 hover:border-[#e6c277]/40 hover:text-[var(--vc-accent)]"
            >
              {mobileOpen ? (
                <X className="size-4" strokeWidth={1.75} aria-hidden="true" />
              ) : (
                <Menu className="size-4" strokeWidth={1.75} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Detached floating obsidian glass sheet for mobile */}
      <AnimatePresence>
        {mobileOpen ? (
          <motion.nav
            id="vc-mobile-nav-sheet"
            aria-label="Mobile navigation"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto mt-2 max-w-6xl rounded-2xl border border-[#e6c277]/20 bg-[#0a0907]/96 p-3 shadow-[0_20px_60px_rgba(0,0,0,0.82)] backdrop-blur-xl md:hidden"
          >
            <div className="space-y-1">
              {navLinks.map((item) => {
                const isActive = pathname === item.href;
                const Icon = item.Icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors duration-150 ${
                      isActive
                        ? "border-[#e6c277]/30 bg-[#e6c277]/[0.1] text-[#f7e7be]"
                        : "border-transparent bg-transparent text-[var(--vc-text-secondary)] hover:border-[#e6c277]/12 hover:bg-[#14120e] hover:text-[var(--vc-text-primary)]"
                    }`}
                  >
                    <span
                      className={`flex size-9 shrink-0 items-center justify-center rounded-lg border ${
                        isActive
                          ? "border-[#e6c277]/35 bg-[#e6c277]/15 text-[var(--vc-accent)]"
                          : "border-[#e6c277]/12 bg-[#14120e] text-[var(--vc-text-muted)]"
                      }`}
                    >
                      <Icon className="size-4" strokeWidth={1.6} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium leading-tight">
                        {item.mobileLabel}
                      </span>
                      <span className="block truncate text-xs text-[var(--vc-text-muted)]">
                        {item.desc}
                      </span>
                    </span>
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-[#e6c277]"
                      />
                    ) : null}
                  </Link>
                );
              })}
            </div>

            <div className="mt-3 border-t border-[#e6c277]/12 pt-3">
              <Link
                href="/create/"
                prefetch={false}
                onClick={() => setMobileOpen(false)}
                className="vc-gold-cta inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold"
              >
                <span>Create cash note</span>
                <ArrowUpRight className="size-4" strokeWidth={2} aria-hidden="true" />
              </Link>
            </div>
          </motion.nav>
        ) : null}
      </AnimatePresence>
    </header>
  );
}
