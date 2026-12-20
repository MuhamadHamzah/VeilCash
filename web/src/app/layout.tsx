import type { Metadata } from "next";
import { Instrument_Sans, JetBrains_Mono, Newsreader } from "next/font/google";
import type { ReactNode } from "react";
import { Footer } from "../components/Footer";
import { NavBar } from "../components/NavBar";
import { WelcomePreloader } from "../components/WelcomePreloader";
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
  metadataBase: new URL("https://veilcash.pro"),
  title: "VeilCash: Zero-Knowledge Digital Cash Links on Stellar",
  description:
    "Private, seedless USDC cash notes and multi-claim drops on Stellar Soroban with selective-disclosure compliance receipts.",
  icons: {
    icon: "/icon.svg",
    apple: "/veilcash-logo.png",
  },
  openGraph: {
    title: "VeilCash: Zero-Knowledge Digital Cash Links on Stellar",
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

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${instrumentSans.variable} ${newsreader.variable} ${jetbrainsMono.variable}`}
    >
      <body className="min-h-dvh flex flex-col">
        <WelcomePreloader />
        <NavBar />

        <main className="flex-1">{children}</main>

        <Footer />
      </body>
    </html>
  );
}
