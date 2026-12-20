import Link from "next/link";
import { ArrowUpRight, ExternalLink, LockKeyhole, ShieldCheck, Wallet } from "lucide-react";
import { BanknoteCard } from "../components/BanknoteCard";
import { HeroCoinShowcase } from "../components/HeroCoinShowcase";
import { TESTNET_DEPLOYMENT } from "../lib/deployments";
import { STELLAR_EXPERT_TESTNET_URL } from "../lib/stellar/constants";

function shortId(id: string): string {
  if (!id) return "Pending deploy";
  return `${id.slice(0, 6)}…${id.slice(-6)}`;
}

export default function HomePage() {
  const vaultId = TESTNET_DEPLOYMENT.vaultContractId;
  const escrowId = TESTNET_DEPLOYMENT.escrowContractId;
  const hasLiveDeployment = Boolean(vaultId && escrowId);

  return (
    <div className="bg-[var(--vc-bg-page)]">
      <HeroCoinShowcase />

      {/* Interactive bearer banknote preview */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="space-y-5 lg:col-span-5">
            <p className="font-mono text-xs text-[var(--vc-accent)]">
              Digital bearer instrument
            </p>
            <h2
              className="text-balance text-3xl font-medium tracking-tight text-[var(--vc-text-primary)] sm:text-4xl"
              style={{ fontFamily: "var(--font-display), Georgia, serif" }}
            >
              <span className="vc-metallic-text">Issued like a note. Verified by math.</span>
            </h2>
            <p className="text-pretty text-sm leading-relaxed text-[var(--vc-text-secondary)]">
              Mint 1-on-1 private vouchers or multi-claim drops up to 100 slots. Every note carries
              a fragment-only spending secret, scannable QR code, and optional Trustless Work
              escrow lock.
            </p>
            <div className="grid gap-3 pt-2 text-xs text-[var(--vc-text-secondary)]">
              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-3.5">
                <LockKeyhole className="mt-0.5 size-4 shrink-0 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                <div>
                  <p className="font-medium text-[var(--vc-text-primary)]">Zero sender-to-receiver link</p>
                  <p className="mt-0.5">ClaimEvent omits sender, commitment, and leaf index.</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5 rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-3.5">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
                <div>
                  <p className="font-medium text-[var(--vc-text-primary)]">Auditable compliance receipt</p>
                  <p className="mt-0.5">Viewing tag lets bearers prove provenance on demand.</p>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7">
            <BanknoteCard
              amountStroops={250_000_000n}
              totalClaims={1}
              mode={0}
              currency="EUR"
              localAmount="23.15"
              commitmentHex="0x4a9f2d8c7b1e3059a8d4f2c6b0e19738c812"
              memo="Freelance design delivery — verifiable private note"
              isPreview
            />
          </div>
        </div>
      </section>

      {/* Ecosystem integrations strip */}
      <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6">
        <div className="grid gap-4 border-t border-[var(--vc-border-hairline)] pt-12 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-5 transition-colors duration-150 hover:border-[var(--vc-border-strong)]">
            <LockKeyhole className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
            <h2 className="mt-3 text-base font-medium text-[var(--vc-text-primary)]">
              ZK on Soroban
            </h2>
            <p className="mt-1.5 text-pretty text-sm text-[var(--vc-text-secondary)]">
              Real Circom BN254 Groth16 proofs and depth-16 Poseidon Merkle trees verified natively
              on-chain with nullifiers.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-5 transition-colors duration-150 hover:border-[var(--vc-border-strong)]">
            <Wallet className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
            <h2 className="mt-3 text-base font-medium text-[var(--vc-text-primary)]">
              Cavos & Passkey Kit
            </h2>
            <p className="mt-1.5 text-pretty text-sm text-[var(--vc-text-secondary)]">
              Seedless onboarding for receivers without browser extensions or seed phrases, with
              WebAuthn smart-wallet fallback.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-5 transition-colors duration-150 hover:border-[var(--vc-border-strong)]">
            <ShieldCheck className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
            <h2 className="mt-3 text-base font-medium text-[var(--vc-text-primary)]">
              Reflector SEP-40 FX
            </h2>
            <p className="mt-1.5 text-pretty text-sm text-[var(--vc-text-secondary)]">
              Live local-currency references for TRY, EUR, IDR, CLP, and USD queried directly from
              Reflector on-chain price oracles.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-surface)] p-5 transition-colors duration-150 hover:border-[var(--vc-border-strong)]">
            <ShieldCheck className="size-4 text-[var(--vc-accent)]" strokeWidth={1.5} aria-hidden="true" />
            <h2 className="mt-3 text-base font-medium text-[var(--vc-text-primary)]">
              Trustless Work escrow
            </h2>
            <p className="mt-1.5 text-pretty text-sm text-[var(--vc-text-secondary)]">
              Bind optional milestone-gated escrow locks directly into the ZK commitment for
              freelance and trade payouts.
            </p>
            <Link
              href="/escrow/"
              prefetch={false}
              className="mt-2.5 inline-flex items-center gap-1 text-sm font-medium text-[var(--vc-accent-ink)] hover:underline"
            >
              Open escrow console
              <ArrowUpRight className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </section>

      {/* Live Stellar Testnet verification panel */}
      <section className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <div className="rounded-2xl border border-[var(--vc-border-strong)] bg-[var(--vc-bg-surface)] p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--vc-border-hairline)] pb-3">
            <div>
              <h2 className="text-base font-medium text-[var(--vc-text-primary)]">
                Live Stellar Testnet verification
              </h2>
              <p className="mt-0.5 text-xs text-[var(--vc-text-secondary)]">
                Deployed Soroban contracts and end-to-end zero-knowledge settlement proofs on
                StellarExpert.
              </p>
            </div>
            <span className="rounded-full border border-[var(--vc-border-strong)] bg-[var(--vc-accent-wash)] px-3 py-1 font-mono text-xs text-[var(--vc-accent-ink)]">
              {hasLiveDeployment ? "Live on Testnet" : "Testnet ready"}
            </span>
          </div>

          <div className="mt-4 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-3">
              <p className="text-[var(--vc-text-muted)]">veilcash_vault contract</p>
              {vaultId ? (
                <a
                  href={`${STELLAR_EXPERT_TESTNET_URL}/contract/${vaultId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-[var(--vc-accent-ink)] hover:underline"
                >
                  {shortId(vaultId)}
                  <ExternalLink className="size-3" strokeWidth={1.5} aria-hidden="true" />
                </a>
              ) : (
                <p className="mt-1 font-mono text-[var(--vc-text-primary)]">Pending deploy</p>
              )}
            </div>

            <div className="rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-3">
              <p className="text-[var(--vc-text-muted)]">veilcash_escrow contract</p>
              {escrowId ? (
                <a
                  href={`${STELLAR_EXPERT_TESTNET_URL}/contract/${escrowId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-[var(--vc-accent-ink)] hover:underline"
                >
                  {shortId(escrowId)}
                  <ExternalLink className="size-3" strokeWidth={1.5} aria-hidden="true" />
                </a>
              ) : (
                <p className="mt-1 font-mono text-[var(--vc-text-primary)]">Pending deploy</p>
              )}
            </div>

            <div className="rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-3">
              <p className="text-[var(--vc-text-muted)]">Verified deposit tx</p>
              {TESTNET_DEPLOYMENT.demoDepositTxHash ? (
                <a
                  href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${TESTNET_DEPLOYMENT.demoDepositTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-[var(--vc-accent-ink)] hover:underline"
                >
                  {shortId(TESTNET_DEPLOYMENT.demoDepositTxHash)}
                  <ExternalLink className="size-3" strokeWidth={1.5} aria-hidden="true" />
                </a>
              ) : (
                <p className="mt-1 font-mono text-[var(--vc-text-primary)]">—</p>
              )}
            </div>

            <div className="rounded-lg border border-[var(--vc-border-hairline)] bg-[var(--vc-bg-raised)] p-3">
              <p className="text-[var(--vc-text-muted)]">Verified ZK claim tx</p>
              {TESTNET_DEPLOYMENT.demoClaimTxHash ? (
                <a
                  href={`${STELLAR_EXPERT_TESTNET_URL}/tx/${TESTNET_DEPLOYMENT.demoClaimTxHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-[var(--vc-accent-ink)] hover:underline"
                >
                  {shortId(TESTNET_DEPLOYMENT.demoClaimTxHash)}
                  <ExternalLink className="size-3" strokeWidth={1.5} aria-hidden="true" />
                </a>
              ) : (
                <p className="mt-1 font-mono text-[var(--vc-text-primary)]">—</p>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
