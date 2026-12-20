"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { VeilCashLogo } from "./VeilCashLogo";

const navLinks = [
  { href: "/", label: "Home" },
  { href: "/create/", label: "Create note" },
  { href: "/claim/", label: "Claim note" },
  { href: "/escrow/", label: "Escrow" },
  { href: "/verify/", label: "Verify receipt" },
] as const;

function normalizePath(p: string | null): string {
  if (!p) return "/";
  return p.endsWith("/") ? p : `${p}/`;
}

export function NavBar() {
  const pathname = normalizePath(usePathname());
  const [hovered, setHovered] = useState<string | null>(null);

  return (
    <header
      data-print-hide="true"
      className="sticky top-0 z-20 border-b border-[var(--vc-border-hairline)] bg-[#050505]/92"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:h-16 sm:flex-nowrap sm:px-6 sm:py-0">
        <Link
          href="/"
          prefetch={false}
          className="group flex shrink-0 items-center transition-transform duration-150 hover:scale-[1.01]"
        >
          <VeilCashLogo size={32} showWordmark />
        </Link>

        <nav
          aria-label="Primary"
          onMouseLeave={() => setHovered(null)}
          className="flex flex-wrap items-center gap-0.5 sm:flex-nowrap sm:gap-1"
        >
          {navLinks.map((item) => {
            const isActive = pathname === item.href;
            const isHovered = hovered === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                onMouseEnter={() => setHovered(item.href)}
                className={`relative inline-flex min-h-11 items-center rounded-lg px-2.5 text-xs font-medium transition-colors duration-150 sm:px-3.5 sm:text-sm ${
                  isActive
                    ? "text-[var(--vc-accent)]"
                    : "text-[var(--vc-text-secondary)] hover:text-[var(--vc-text-primary)]"
                }`}
              >
                {isActive ? (
                  <motion.span
                    layoutId="vc-nav-active"
                    aria-hidden="true"
                    transition={{ type: "spring", stiffness: 360, damping: 32 }}
                    className="absolute inset-0 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-accent-wash)]"
                  />
                ) : null}
                {!isActive && isHovered ? (
                  <motion.span
                    layoutId="vc-nav-hover"
                    aria-hidden="true"
                    transition={{ type: "spring", stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-lg bg-[#e6c277]/[0.06]"
                  />
                ) : null}
                <span className="relative z-10">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
