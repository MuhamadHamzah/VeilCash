import type { Metadata } from "next";
import { Instrument_Sans, JetBrains_Mono, Newsreader } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";
import { VeilCashLogo } from "../components/VeilCashLogo";
import "./globals.css";

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-sans",
  display: "swap",
});

const newsreader = Newsreader({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-display",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://veilcash.xyz"),
  title: "VeilCash — Zero-Knowledge Digital Cash Links on Stellar",
  description:
    "Private, seedless USDC cash notes and multi-claim drops on Stellar Soroban with selective-disclosure compliance receipts.",
  icons: {
    icon: "/icon.svg",
    apple: "/veilcash-logo.png",
  },
  openGraph: {
    title: "VeilCash — Zero-Knowledge Digital Cash Links on Stellar",
    description:
      "Private, seedless USDC cash notes and multi-claim drops on Stellar Soroban with selective-disclosure compliance receipts.",
    images: [
      {
        url: "/veilcash-logo.png",
        width: 1024,
        height: 1024,
        alt: "VeilCash logo",
      },
    ],
  },
};

const navLinks = [
  { href: "/create/", label: "Create note" },
  { href: "/claim/", label: "Claim note" },
  { href: "/escrow/", label: "Escrow" },
  { href: "/verify/", label: "Verify receipt" },
] as const;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${instrumentSans.variable} ${newsreader.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-dvh flex flex-col">
        <header
          data-print-hide="true"
          className="sticky top-0 z-20 border-b border-[var(--vc-border-hairline)] bg-[#050505]/95"
        >
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:h-16 sm:flex-nowrap sm:px-6 sm:py-0">
            <Link
              href="/"
              prefetch={false}
              className="flex shrink-0 items-center"
            >
              <VeilCashLogo size={32} showWordmark />
            </Link>
            <nav aria-label="Primary" className="flex flex-wrap items-center gap-0.5 sm:flex-nowrap sm:gap-2">
              {navLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  className="inline-flex min-h-11 items-center rounded-lg px-2.5 text-xs font-medium text-[var(--vc-text-secondary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)] hover:text-[var(--vc-text-primary)] sm:px-3 sm:text-sm"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>

        <main className="flex-1">{children}</main>

        <footer
          data-print-hide="true"
          className="border-t border-[var(--vc-border-hairline)] py-6 text-sm text-[var(--vc-text-muted)]"
        >
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <p className="text-pretty">
              VeilCash — BN254 Groth16 bearer USDC cash notes on Stellar Testnet.
            </p>
            <p className="inline-flex items-center gap-2 font-mono text-xs tabular-nums">
              <VeilCashLogo size={20} />
              <span>veilcash.xyz</span>
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
