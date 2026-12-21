"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  ExternalLink,
  Fingerprint,
  LogOut,
  RefreshCw,
  Sparkles,
  Wallet,
} from "lucide-react";
import {
  acquireTestUsdc,
  getBalances,
  shortAddress,
  type SessionWallet,
  type WalletBalances,
} from "../lib/session";
import { CAVOS_APP_ID, STELLAR_EXPERT_TESTNET_URL } from "../lib/stellar/constants";
import type { SeedlessWalletSession } from "../lib/stellar/wallet";
import { connectSeedlessWallet } from "../lib/stellar/wallet";

export type ConnectedWallet =
  | {
      kind: "seedless";
      session: SeedlessWalletSession;
      address: string;
      label: string;
    }
  | {
      kind: "session";
      session: SessionWallet;
      address: string;
      label: string;
    };

export interface WalletBarProps {
  wallet: ConnectedWallet | null;
  onChange: (wallet: ConnectedWallet | null) => void;
  showUsdcFaucet?: boolean;
  defaultSessionRole?: "sender" | "receiver";
  purpose?: "sender" | "receiver" | "escrow";
  onStatusMessage?: (msg: string) => void;
  refreshTrigger?: number;
}

type BusyKind = "cavos" | "passkey" | "faucet" | "usdc";

const CONNECT_STAGES: Record<BusyKind, readonly [string, string, string]> = {
  cavos: [
    "Deriving seedless vault",
    "Funding Stellar Testnet account",
    "Syncing Testnet balances",
  ],
  passkey: [
    "Confirm passkey (1/2 create, 2/2 bind)",
    "Deploying smart wallet on Soroban",
    "Syncing Testnet balances",
  ],
  faucet: [
    "Generating Testnet session key",
    "Funding account via Friendbot",
    "Syncing Testnet balances",
  ],
  usdc: [
    "Funding fresh Testnet wallet",
    "Opening USDC trustline on Stellar",
    "Swapping XLM for 10 USDC on DEX",
  ],
};

function GoldArcSpinner({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`${className} shrink-0 animate-spin`}
      style={{ animationDuration: "0.75s" }}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="rgba(230, 194, 119, 0.24)"
        strokeWidth="2.4"
      />
      <path
        d="M12 3a9 9 0 0 1 9 9"
        stroke="#e6c277"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function OrbitingGoldDot() {
  return (
    <span className="relative inline-flex size-[18px] shrink-0 items-center justify-center" aria-hidden="true">
      <span className="absolute inset-0 rounded-full border border-[#e6c277]/28" />
      <span className="size-1.5 rounded-full bg-[#e6c277]/80" />
      <span
        className="absolute inset-0 animate-spin"
        style={{ animationDuration: "1.35s" }}
      >
        <span className="absolute -top-0.5 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-[#f5df9f] shadow-[0_0_8px_rgba(230,194,119,0.9)]" />
      </span>
    </span>
  );
}

function LiveConnectStrip({
  busy,
  stageIndex,
  elapsedMs,
}: {
  busy: BusyKind | null;
  stageIndex: 0 | 1 | 2;
  elapsedMs: number;
}) {
  return (
    <AnimatePresence initial={false}>
      {busy ? (
        <motion.div
          key="vc-live-connect-strip"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="overflow-hidden"
        >
          <div className="relative mt-3 overflow-hidden rounded-lg border border-[#e6c277]/22 bg-[#0b0a08] px-3 py-2.5">
            {/* Indeterminate champagne-gold comet progress track */}
            <div
              aria-hidden="true"
              className="absolute inset-x-0 top-0 h-[2px] overflow-hidden bg-[#e6c277]/12"
            >
              <div className="vc-comet-bar h-full w-1/3 rounded-full" />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <OrbitingGoldDot />
                <div className="min-w-0 overflow-hidden">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.p
                      key={`${busy}-${stageIndex}`}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className="truncate text-xs font-medium text-[#f5e7c2]"
                    >
                      {CONNECT_STAGES[busy][stageIndex]}
                    </motion.p>
                  </AnimatePresence>
                </div>
              </div>

              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#e6c277]/80">
                {(elapsedMs / 1000).toFixed(1)}s
              </span>
            </div>

            {/* 3-step mini-stepper */}
            <div className="mt-2.5 grid grid-cols-3 gap-1.5" aria-hidden="true">
              {([0, 1, 2] as const).map((idx) => {
                const isDone = idx < stageIndex;
                const isActive = idx === stageIndex;
                return (
                  <div
                    key={idx}
                    className={`flex items-center gap-1.5 rounded-full border px-2 py-1 text-[10px] transition-colors duration-200 ${
                      isDone
                        ? "border-[#e6c277]/45 bg-[#e6c277]/15 text-[#f7e7be]"
                        : isActive
                          ? "border-[#e6c277]/40 bg-[#e6c277]/[0.08] text-[#f5e7c2]"
                          : "border-[#e6c277]/12 bg-transparent text-[var(--vc-text-muted)]"
                    }`}
                  >
                    {isDone ? (
                      <span className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full bg-[#e6c277] text-[#090806]">
                        <Check className="size-2.5" strokeWidth={2.8} />
                      </span>
                    ) : isActive ? (
                      <span className="relative inline-flex size-2.5 shrink-0 items-center justify-center">
                        <span className="vc-pulse-ring absolute inline-flex h-full w-full rounded-full bg-[#e6c277]/75" />
                        <span className="relative inline-flex size-1.5 rounded-full bg-[#e6c277]" />
                      </span>
                    ) : (
                      <span className="inline-flex size-1.5 shrink-0 rounded-full bg-[#e6c277]/28" />
                    )}
                    <span className="truncate font-mono">
                      {idx === 0 ? "Step 1" : idx === 1 ? "Step 2" : "Step 3"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

export function WalletBar({
  wallet,
  onChange,
  showUsdcFaucet = false,
  defaultSessionRole = "sender",
  purpose = "sender",
  onStatusMessage,
  refreshTrigger = 0,
}: WalletBarProps) {
  const [busy, setBusy] = useState<BusyKind | null>(null);
  const [stageIndex, setStageIndex] = useState<0 | 1 | 2>(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [balancePulse, setBalancePulse] = useState(false);
  const [error, setError] = useState<string>("");
  const [balances, setBalances] = useState<WalletBalances | null>(null);
  const prevBalancesRef = useRef<string | null>(null);
  const pulseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!busy) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => {
      window.clearInterval(timer);
    };
  }, [busy]);

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  const applyBalances = useCallback((next: WalletBalances) => {
    const key = `${Number(next.usdc).toFixed(2)}:${Number(next.xlm).toFixed(2)}`;
    const prev = prevBalancesRef.current;
    prevBalancesRef.current = key;
    setBalances(next);
    if (prev !== null && prev !== key) {
      setBalancePulse(true);
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      pulseTimerRef.current = window.setTimeout(() => {
        setBalancePulse(false);
      }, 900);
    }
  }, []);

  const refreshBalances = useCallback(
    async (addr: string) => {
      setRefreshing(true);
      try {
        const next = await getBalances(addr);
        applyBalances(next);
      } finally {
        setRefreshing(false);
      }
    },
    [applyBalances],
  );

  useEffect(() => {
    if (!wallet?.address) {
      prevBalancesRef.current = null;
      return;
    }
    const addr = wallet.address;
    let active = true;
    const syncOnce = () => {
      getBalances(addr)
        .then((next) => {
          if (active) applyBalances(next);
        })
        .catch(() => {
          // Ignore transient Horizon polling errors
        });
    };

    syncOnce();

    // Follow-up sync shortly after tx confirmation so Horizon ledger indexing catches up
    const followUpTimer =
      refreshTrigger > 0 ? window.setTimeout(syncOnce, 2500) : null;

    // Lightweight real-time polling while tab is visible
    const pollInterval = window.setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        syncOnce();
      }
    }, 5000);

    return () => {
      active = false;
      if (followUpTimer !== null) window.clearTimeout(followUpTimer);
      window.clearInterval(pollInterval);
    };
  }, [wallet?.address, refreshTrigger, applyBalances]);

  function startBusy(kind: BusyKind) {
    setElapsedMs(0);
    setStageIndex(0);
    setBusy(kind);
    setError("");
  }

  async function handleConnectCavos() {
    startBusy("cavos");
    onStatusMessage?.("Connecting seedless wallet via Cavos on Stellar Testnet");
    try {
      const session = await connectSeedlessWallet({ preferredProvider: "cavos" });
      setStageIndex(1);
      await session.ensureReady();
      setStageIndex(2);
      const label =
        session.provider === "cavos-hosted"
          ? "Cavos (sponsored)"
          : session.provider === "cavos-self-funded"
            ? "Cavos (Testnet)"
            : "Passkey smart wallet";
      onChange({
        kind: "seedless",
        session,
        address: session.address,
        label,
      });
      onStatusMessage?.(`Connected ${label} (${shortAddress(session.address)})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect Cavos wallet.");
    } finally {
      setBusy(null);
    }
  }

  async function handleConnectPasskey() {
    startBusy("passkey");
    onStatusMessage?.("Prompting device passkey via Passkey Kit");
    try {
      const session = await connectSeedlessWallet({ preferredProvider: "passkey" });
      setStageIndex(1);
      await session.ensureReady();
      setStageIndex(2);
      onChange({
        kind: "seedless",
        session,
        address: session.address,
        label: "Passkey Kit",
      });
      onStatusMessage?.(`Connected Passkey Kit (${shortAddress(session.address)})`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Passkey authentication was cancelled or is unavailable in this browser.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleQuickTestnetSession() {
    startBusy("faucet");
    onStatusMessage?.("Funding a fresh Testnet account via Friendbot");
    try {
      const { loadSession, ensureFunded } = await import("../lib/session");
      const session = loadSession(defaultSessionRole);
      setStageIndex(1);
      await ensureFunded(session);
      setStageIndex(2);
      onChange({
        kind: "session",
        session,
        address: session.address,
        label: "Testnet session",
      });
      await refreshBalances(session.address);
      onStatusMessage?.(`Testnet session ready (${shortAddress(session.address)})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Friendbot funding failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleAcquireUsdc() {
    if (!wallet || wallet.kind !== "session") {
      // Create a funded browser Testnet session so deposits work in 1 click without Freighter
      startBusy("usdc");
      try {
        const { loadSession } = await import("../lib/session");
        const session = loadSession(defaultSessionRole);
        onStatusMessage?.("Funding via Friendbot and swapping XLM for 10 Testnet USDC");
        setStageIndex(1);
        await acquireTestUsdc(session, "10.0000000");
        setStageIndex(2);
        onChange({
          kind: "session",
          session,
          address: session.address,
          label: "Testnet session",
        });
        await refreshBalances(session.address);
        onStatusMessage?.("10.00 Testnet USDC acquired on Stellar Testnet");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to acquire Testnet USDC.");
      } finally {
        setBusy(null);
      }
      return;
    }

    startBusy("usdc");
    onStatusMessage?.("Swapping Testnet XLM for 10 USDC on Stellar DEX");
    try {
      setStageIndex(1);
      await acquireTestUsdc(wallet.session, "10.0000000");
      setStageIndex(2);
      await refreshBalances(wallet.address);
      onStatusMessage?.("10.00 Testnet USDC added to your Testnet session");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to acquire Testnet USDC.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    if (wallet?.kind === "seedless") {
      try {
        await wallet.session.disconnect();
      } catch {
        // Ignore disconnect cleanup error
      }
    }
    onChange(null);
    setBalances(null);
    setError("");
  }

  const isCavosBusy = busy === "cavos";
  const isPasskeyBusy = busy === "passkey";
  const isUsdcBusy = busy === "usdc";
  const isFaucetBusy = busy === "faucet";

  return (
    <AnimatePresence mode="wait" initial={false}>
      {wallet ? (
        <motion.div
          key="vc-wallet-connected"
          initial={{ opacity: 0, y: 6, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.99 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-4"
        >
          {/* One-shot champagne-gold confirmation flash */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0.72 }}
            animate={{ opacity: 0 }}
            transition={{ duration: 0.8, ease: "easeOut" }}
            className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-[#e6c277]/70 ring-inset"
            style={{
              background:
                "radial-gradient(circle at top right, rgba(230, 194, 119, 0.16), transparent 65%)",
            }}
          />

          <div className="relative flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[var(--vc-text-muted)]">
                <Wallet
                  className="size-3.5 text-[var(--vc-accent)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span className="font-medium text-[var(--vc-text-primary)]">{wallet.label}</span>
                <span aria-hidden="true">·</span>
                <span>Stellar Testnet</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                  <span className="relative inline-flex size-1.5" aria-hidden="true">
                    <span className="vc-pulse-ring absolute inline-flex h-full w-full rounded-full bg-emerald-400/75" />
                    <span className="relative inline-flex size-1.5 rounded-full bg-emerald-400" />
                  </span>
                  Live
                </span>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span
                  data-testid="wallet-address"
                  className="font-mono text-xs break-all text-[var(--vc-text-primary)]"
                >
                  {wallet.address}
                </span>
                <a
                  href={`${STELLAR_EXPERT_TESTNET_URL}/${wallet.address.startsWith("C") ? "contract" : "account"}/${wallet.address}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open wallet on StellarExpert"
                  className="shrink-0 text-[var(--vc-accent-ink)] hover:opacity-80"
                >
                  <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                </a>
              </div>

              <div className="mt-1.5 min-h-4">
                <AnimatePresence mode="wait" initial={false}>
                  {balances ? (
                    <motion.p
                      key="balances-loaded"
                      initial={{ opacity: 0, y: 3 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      className={`inline-block rounded px-1 -mx-1 font-mono text-xs tabular-nums transition-colors duration-300 ${
                        balancePulse
                          ? "bg-[#e6c277]/18 text-[#f7e7be]"
                          : "text-[var(--vc-text-secondary)]"
                      }`}
                    >
                      {Number(balances.usdc).toFixed(2)} USDC · {Number(balances.xlm).toFixed(2)}{" "}
                      XLM
                    </motion.p>
                  ) : (
                    <motion.div
                      key="balances-skeleton"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.15 }}
                      className="flex items-center gap-2"
                      aria-label="Loading balances"
                    >
                      <span className="vc-skeleton-gold inline-block h-4 w-20 rounded-md" />
                      <span className="vc-skeleton-gold inline-block h-4 w-16 rounded-md" />
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {showUsdcFaucet ? (
                <button
                  type="button"
                  onClick={handleAcquireUsdc}
                  disabled={busy !== null}
                  className={`relative inline-flex min-h-11 items-center gap-1.5 overflow-hidden rounded-lg border px-3 text-xs font-medium transition-all duration-200 ${
                    isUsdcBusy
                      ? "border-[#e6c277]/55 bg-[#16130d] text-[#f7e7be] shadow-[0_0_24px_rgba(230,194,119,0.18)]"
                      : "border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] text-[var(--vc-text-primary)] hover:bg-[var(--vc-border-hairline)] disabled:opacity-45"
                  }`}
                >
                  {isUsdcBusy ? (
                    <span
                      aria-hidden="true"
                      className="vc-btn-shimmer pointer-events-none absolute inset-0"
                    />
                  ) : null}
                  <AnimatePresence mode="popLayout" initial={false}>
                    {isUsdcBusy ? (
                      <motion.span
                        key="usdc-spin"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.16 }}
                        className="relative z-10 inline-flex"
                      >
                        <GoldArcSpinner className="size-3.5" />
                      </motion.span>
                    ) : (
                      <motion.span
                        key="usdc-icon"
                        initial={{ opacity: 0, scale: 0.7 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.7 }}
                        transition={{ duration: 0.16 }}
                        className="relative z-10 inline-flex"
                      >
                        <Sparkles
                          className="size-3.5 text-[var(--vc-accent)]"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </motion.span>
                    )}
                  </AnimatePresence>
                  <span className="relative z-10">
                    {isUsdcBusy ? "Getting USDC…" : "Get 10 Testnet USDC"}
                  </span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => refreshBalances(wallet.address)}
                disabled={refreshing}
                aria-label="Refresh balances"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] text-[var(--vc-text-secondary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)] disabled:opacity-70"
              >
                <RefreshCw
                  className={`size-4 ${refreshing ? "animate-spin text-[var(--vc-accent)]" : ""}`}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={handleDisconnect}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] px-3 text-xs font-medium text-[var(--vc-text-secondary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)] hover:text-[var(--vc-text-primary)]"
              >
                <LogOut className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
                Disconnect
              </button>
            </div>
          </div>

          <LiveConnectStrip busy={busy} stageIndex={stageIndex} elapsedMs={elapsedMs} />

          {error ? (
            <p role="alert" className="mt-2 text-xs text-[var(--vc-negative)]">
              {error}
            </p>
          ) : null}
        </motion.div>
      ) : (
        <motion.div
          key="vc-wallet-disconnected"
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4, scale: 0.99 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-4"
        >
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-[var(--vc-text-primary)]">
              {purpose === "receiver"
                ? "Connect a seedless receiving wallet"
                : purpose === "escrow"
                  ? "Connect wallet for escrow operations"
                  : "Connect a Testnet wallet to fund the note"}
            </p>
            <p className="text-xs text-[var(--vc-text-secondary)]">
              {CAVOS_APP_ID
                ? "No seed phrases or browser extensions required. Cavos hosted sponsorship active."
                : "Cavos runs in self-funded Testnet mode (no app ID required). Passkey Kit provides WebAuthn smart wallets."}
            </p>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="cavos-login-btn"
              onClick={handleConnectCavos}
              disabled={busy !== null}
              className={`relative inline-flex min-h-11 items-center gap-2 overflow-hidden rounded-lg px-4 text-sm font-semibold transition-all duration-200 ${
                isCavosBusy
                  ? "border border-[#e6c277]/55 bg-[#16130d] text-[#f7e7be] shadow-[0_0_24px_rgba(230,194,119,0.18)]"
                  : "vc-gold-cta disabled:opacity-45"
              }`}
            >
              {isCavosBusy ? (
                <span
                  aria-hidden="true"
                  className="vc-btn-shimmer pointer-events-none absolute inset-0"
                />
              ) : null}
              <AnimatePresence mode="popLayout" initial={false}>
                {isCavosBusy ? (
                  <motion.span
                    key="cavos-spin"
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={{ duration: 0.16 }}
                    className="relative z-10 inline-flex"
                  >
                    <GoldArcSpinner />
                  </motion.span>
                ) : (
                  <motion.span
                    key="cavos-icon"
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={{ duration: 0.16 }}
                    className="relative z-10 inline-flex"
                  >
                    <Wallet className="size-4" strokeWidth={1.5} aria-hidden="true" />
                  </motion.span>
                )}
              </AnimatePresence>
              <span className="relative z-10">
                {isCavosBusy ? "Connecting Cavos…" : "Connect with Cavos"}
              </span>
            </button>

            <button
              type="button"
              data-testid="passkey-login-btn"
              onClick={handleConnectPasskey}
              disabled={busy !== null}
              className={`relative inline-flex min-h-11 items-center gap-2 overflow-hidden rounded-lg border px-4 text-sm font-medium transition-all duration-200 ${
                isPasskeyBusy
                  ? "border-[#e6c277]/55 bg-[#16130d] text-[#f7e7be] shadow-[0_0_24px_rgba(230,194,119,0.18)]"
                  : "border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] text-[var(--vc-text-primary)] hover:bg-[var(--vc-bg-raised)] disabled:opacity-45"
              }`}
            >
              {isPasskeyBusy ? (
                <span
                  aria-hidden="true"
                  className="vc-btn-shimmer pointer-events-none absolute inset-0"
                />
              ) : null}
              <AnimatePresence mode="popLayout" initial={false}>
                {isPasskeyBusy ? (
                  <motion.span
                    key="passkey-spin"
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={{ duration: 0.16 }}
                    className="relative z-10 inline-flex"
                  >
                    <GoldArcSpinner />
                  </motion.span>
                ) : (
                  <motion.span
                    key="passkey-icon"
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={{ duration: 0.16 }}
                    className="relative z-10 inline-flex"
                  >
                    <Fingerprint
                      className="size-4 text-[var(--vc-text-secondary)]"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  </motion.span>
                )}
              </AnimatePresence>
              <span className="relative z-10">
                {isPasskeyBusy ? "Opening passkey…" : "Connect with Passkey"}
              </span>
            </button>

            {showUsdcFaucet ? (
              <button
                type="button"
                onClick={handleAcquireUsdc}
                disabled={busy !== null}
                className={`relative inline-flex min-h-11 items-center gap-2 overflow-hidden rounded-lg border px-3.5 text-sm font-medium transition-all duration-200 ${
                  isUsdcBusy
                    ? "border-[#e6c277]/55 bg-[#16130d] text-[#f7e7be] shadow-[0_0_24px_rgba(230,194,119,0.18)]"
                    : "border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] text-[var(--vc-text-primary)] hover:border-[var(--vc-border-strong)] disabled:opacity-45"
                }`}
              >
                {isUsdcBusy ? (
                  <span
                    aria-hidden="true"
                    className="vc-btn-shimmer pointer-events-none absolute inset-0"
                  />
                ) : null}
                <AnimatePresence mode="popLayout" initial={false}>
                  {isUsdcBusy ? (
                    <motion.span
                      key="faucet-usdc-spin"
                      initial={{ opacity: 0, scale: 0.7 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.7 }}
                      transition={{ duration: 0.16 }}
                      className="relative z-10 inline-flex"
                    >
                      <GoldArcSpinner />
                    </motion.span>
                  ) : (
                    <motion.span
                      key="faucet-usdc-icon"
                      initial={{ opacity: 0, scale: 0.7 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.7 }}
                      transition={{ duration: 0.16 }}
                      className="relative z-10 inline-flex"
                    >
                      <Sparkles
                        className="size-4 text-[var(--vc-accent)]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    </motion.span>
                  )}
                </AnimatePresence>
                <span className="relative z-10">
                  {isUsdcBusy ? "Preparing 10 USDC…" : "Quick Testnet wallet + 10 USDC"}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleQuickTestnetSession}
                disabled={busy !== null}
                className={`relative inline-flex min-h-11 items-center gap-2 overflow-hidden rounded-lg border px-3.5 text-sm font-medium transition-all duration-200 ${
                  isFaucetBusy
                    ? "border-[#e6c277]/55 bg-[#16130d] text-[#f7e7be] shadow-[0_0_24px_rgba(230,194,119,0.18)]"
                    : "border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] text-[var(--vc-text-primary)] hover:border-[var(--vc-border-strong)] disabled:opacity-45"
                }`}
              >
                {isFaucetBusy ? (
                  <span
                    aria-hidden="true"
                    className="vc-btn-shimmer pointer-events-none absolute inset-0"
                  />
                ) : null}
                {isFaucetBusy ? (
                  <span className="relative z-10 inline-flex">
                    <GoldArcSpinner />
                  </span>
                ) : null}
                <span className="relative z-10">
                  {isFaucetBusy ? "Funding…" : "Quick Testnet session"}
                </span>
              </button>
            )}
          </div>

          <LiveConnectStrip busy={busy} stageIndex={stageIndex} elapsedMs={elapsedMs} />

          {error ? (
            <p role="alert" className="mt-3 text-xs text-[var(--vc-negative)]">
              {error}
            </p>
          ) : null}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
