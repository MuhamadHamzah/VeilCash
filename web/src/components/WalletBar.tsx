"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Fingerprint, LogOut, RefreshCw, Sparkles, Wallet } from "lucide-react";
import { acquireTestUsdc, getBalances, shortAddress, type SessionWallet, type WalletBalances } from "../lib/session";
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
}

export function WalletBar({
  wallet,
  onChange,
  showUsdcFaucet = false,
  defaultSessionRole = "sender",
  purpose = "sender",
  onStatusMessage,
}: WalletBarProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string>("");
  const [balances, setBalances] = useState<WalletBalances | null>(null);

  const refreshBalances = useCallback(async (addr: string) => {
    const next = await getBalances(addr);
    setBalances(next);
  }, []);

  useEffect(() => {
    if (!wallet?.address) return;
    let active = true;
    getBalances(wallet.address)
      .then((next) => {
        if (active) setBalances(next);
      })
      .catch(() => {
        // Ignore transient Horizon polling errors
      });
    return () => {
      active = false;
    };
  }, [wallet?.address]);

  async function handleConnectCavos() {
    setBusy("cavos");
    setError("");
    onStatusMessage?.("Connecting seedless wallet via Cavos on Stellar Testnet");
    try {
      const session = await connectSeedlessWallet({ preferredProvider: "cavos" });
      await session.ensureReady();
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
    setBusy("passkey");
    setError("");
    onStatusMessage?.("Prompting device passkey via Passkey Kit");
    try {
      const session = await connectSeedlessWallet({ preferredProvider: "passkey" });
      await session.ensureReady();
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
    setBusy("faucet");
    setError("");
    onStatusMessage?.("Funding a fresh Testnet account via Friendbot");
    try {
      const { loadSession, ensureFunded } = await import("../lib/session");
      const session = loadSession(defaultSessionRole);
      await ensureFunded(session);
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
      setBusy("usdc");
      setError("");
      try {
        const { loadSession } = await import("../lib/session");
        const session = loadSession(defaultSessionRole);
        onStatusMessage?.("Funding via Friendbot and swapping XLM for 10 Testnet USDC");
        await acquireTestUsdc(session, "10.0000000");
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

    setBusy("usdc");
    setError("");
    onStatusMessage?.("Swapping Testnet XLM for 10 USDC on Stellar DEX");
    try {
      await acquireTestUsdc(wallet.session, "10.0000000");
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

  if (wallet) {
    return (
      <div className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-[var(--vc-text-muted)]">
              <Wallet className="size-3.5 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
              <span className="font-medium text-[var(--vc-text-primary)]">{wallet.label}</span>
              <span aria-hidden="true">·</span>
              <span>Stellar Testnet</span>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <span
                data-testid="wallet-address"
                className="font-mono text-xs text-[var(--vc-text-primary)] break-all"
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
            {balances ? (
              <p className="mt-1 font-mono text-xs tabular-nums text-[var(--vc-text-secondary)]">
                {Number(balances.usdc).toFixed(2)} USDC · {Number(balances.xlm).toFixed(2)} XLM
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {showUsdcFaucet ? (
              <button
                type="button"
                onClick={handleAcquireUsdc}
                disabled={busy !== null}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-raised)] px-3 text-xs font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-border-hairline)] disabled:opacity-50"
              >
                <Sparkles className="size-3.5 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                {busy === "usdc" ? "Getting USDC…" : "Get 10 Testnet USDC"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => refreshBalances(wallet.address)}
              aria-label="Refresh balances"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] text-[var(--vc-text-secondary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)]"
            >
              <RefreshCw className="size-4" strokeWidth={1.5} aria-hidden="true" />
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
        {error ? (
          <p role="alert" className="mt-2 text-xs text-[var(--vc-negative)]">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-4">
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

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="cavos-login-btn"
          onClick={handleConnectCavos}
          disabled={busy !== null}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[var(--vc-accent)] px-4 text-sm font-medium text-white transition-colors duration-150 hover:bg-[var(--vc-accent-hover)] disabled:opacity-50"
        >
          <Wallet className="size-4" strokeWidth={1.5} aria-hidden="true" />
          {busy === "cavos" ? "Connecting Cavos…" : "Connect with Cavos"}
        </button>

        <button
          type="button"
          data-testid="passkey-login-btn"
          onClick={handleConnectPasskey}
          disabled={busy !== null}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] px-4 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:bg-[var(--vc-bg-raised)] disabled:opacity-50"
        >
          <Fingerprint className="size-4 text-[var(--vc-text-secondary)]" strokeWidth={1.5} aria-hidden="true" />
          {busy === "passkey" ? "Opening passkey…" : "Connect with Passkey"}
        </button>

        {showUsdcFaucet ? (
          <button
            type="button"
            onClick={handleAcquireUsdc}
            disabled={busy !== null}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:border-[var(--vc-border-strong)] disabled:opacity-50"
          >
            <Sparkles className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
            {busy === "usdc" ? "Preparing 10 USDC…" : "Quick Testnet wallet + 10 USDC"}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleQuickTestnetSession}
            disabled={busy !== null}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] px-3.5 text-sm font-medium text-[var(--vc-text-primary)] transition-colors duration-150 hover:border-[var(--vc-border-strong)] disabled:opacity-50"
          >
            {busy === "faucet" ? "Funding…" : "Quick Testnet session"}
          </button>
        )}
      </div>

      {error ? (
        <p role="alert" className="text-xs text-[var(--vc-negative)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
