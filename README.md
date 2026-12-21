# VeilCash (`veilcash.pro`)

**Zero-Knowledge USDC Bearer Notes & Multi-Claim Drops on Stellar/Soroban.**

Built for the **Build Your Bridge: Hackathon** (`Build your Bridge` track).

- **Live Demo:** https://veilcash.pro
- **Repository:** https://github.com/MuhamadHamzah/VeilCash

### 1-Minute Judge Tour (Zero Setup)
1. **Create Cash Note (`/create/`):** Click **Quick Testnet wallet + 10 USDC** (auto-funded via Friendbot and swapped on Stellar Testnet DEX), pick **1-on-1 voucher** or **Multi-claim drop**, toggle optional **Reflector FX** (`TRY`/`EUR`/`IDR`/`CLP`/`USD`) or **Escrow**, then mint a bearer banknote card + `#` claim link & QR.
2. **Claim Privately (`/claim/`):** Open the claim link in an Incognito tab, connect a fresh receiver (**Cavos**, **Passkey Kit**, or **Quick Testnet session**), generate a real **BN254 Groth16 proof** in the browser, and settle USDC with zero sender-to-receiver link on StellarExpert.
3. **Verify Compliance Receipt (`/verify/`):** Paste the issued **Selective Disclosure Compliance Receipt JSON** and run offline or on-chain verification against `veilcash_vault`.
4. **Milestone Escrow (`/escrow/`):** Inspect the verified 5-step Testnet escrow lifecycle or create and release a new milestone escrow.

### Honest Limits & Mainnet Roadmap
- **Testnet only:** Do not use real funds. Deployed smart contracts and the single-contributor Groth16 `.zkey` setup are unaudited hackathon prototypes.
- **Escrow binding:** `escrowTag` (`sha256_248(escrowId)`) binds escrow metadata cryptographically into the ZK commitment, `DepositEvent`, and `ClaimEvent`; on-chain claim locking inside `veilcash_vault` is planned for the Mainnet version.
- **Mainnet path:** Multi-party Phase 2 trusted setup ceremony, third-party Soroban & circuit audit, hosted Cavos sponsorship configuration, and production compliance tooling.

---

## 1. Problem & Solution

### The Problem
Standard USDC transfers on Stellar are public forever: once you pay a freelancer, merchant, or friend \$20 USDC, anyone can open StellarExpert, click your address, and inspect your full balance, salary history, and every counterparty you have ever paid. Meanwhile, non-crypto receivers still hit onboarding friction with seed phrases and browser extensions.

### The Solution
**VeilCash** brings the privacy and simplicity of physical cash, with the speed and global reach of Stellar, through **two everyday flows**:

1. **Create Cash Note (Send):** Deposit USDC into the `veilcash_vault` Soroban smart contract in **1-on-1 private voucher** mode or **multi-claim drop** mode (like DANA Kaget, up to 100 slots). VeilCash mints a cryptographic **digital bearer banknote card** with a shareable claim link and scannable QR code (WhatsApp, Telegram, or offline print). The spending secret stays strictly in the URL `#` fragment and never leaves the browser.
2. **Claim Cash Note (Receive):** Open the link or scan the QR code, sign in seedlessly via **Cavos** (with **Passkey Kit** WebAuthn smart-wallet fallback), generate a **BN254 Groth16 zero-knowledge proof** + **nullifier** directly in the browser, and settle USDC on Stellar Testnet via an unlinked relayer, **with zero sender-to-receiver link on StellarExpert**. Every settlement issues a verifiable **Selective Disclosure Compliance Receipt** JSON certificate so provenance can be proven on demand to auditors or tax authorities without exposing privacy to the public.

---

## 2. Architecture

```mermaid
flowchart LR
    S["Sender"] -->|"1. Deposit USDC + Poseidon(5) commitment"| V["veilcash_vault (Soroban BN254 Groth16)"]
    V -->|"2. Insert leaf into depth-16 Merkle tree"| M["On-Chain Root History (64 roots)"]
    S -.->|"3. Share #v=1&s=... link or QR (offline / WA / TG)"| R["Receiver (Cavos / Passkey Kit)"]
    R -->|"4. Rebuild tree & generate Groth16 proof in browser"| Z["snarkjs (veilcash_note.wasm + .zkey)"]
    Z -->|"5. Unlinked relayer submits proof + nullifier"| V
    V -->|"6. Pairing check OK, mark nullifier spent, transfer USDC"| R
    V -->|"7. ClaimEvent (zero sender address)"| C["Compliance Receipt JSON"]
    S -.->|"Optional escrowTag ZK metadata"| E["veilcash_escrow / Trustless Work"]
    F["Reflector SEP-40 Oracle"] -.->|"Live TRY / EUR / IDR / CLP / USD"| S
```

### Cryptographic Design (`circuits/veilcash_note.circom`)
- **Curve & Proving System:** BN254 Groth16 (`circom 2.2.3`, `snarkjs 0.8.1`), verified natively on Soroban 30.1.0 using `env.crypto().bn254()` pairing checks.
- **Constraints:** 4,569 R1CS constraints (`k=13` PSE Hermez powers of tau).
- **Commitment:** `Poseidon(5)([secret, amountPerClaim, totalClaims, modeTag, escrowTag])`.
- **Nullifier:** `Poseidon(2)([secret, claimIndex])`: prevents double-claiming per slot while preserving unlinkability across deposits and claims.
- **Selective Disclosure Viewing Tag:** `Poseidon(2)([secret, 999])`: recorded on the compliance receipt so the bearer can prove provenance to an auditor on demand.
- **Public Signals (7, canonical order):**
  1. `root` (depth-16 Poseidon Merkle root, verified against a 64-root ring buffer)
  2. `nullifierHash`
  3. `recipientHash` (`sha256(recipientAddress)` masked to 248 bits; prevents front-running without requiring `recipient.require_auth()`)
  4. `amountPerClaim` (positive 64-bit stroops)
  5. `totalClaims` (`1` for voucher, `2..100` for multi-claim drop)
  6. `modeTag` (`0` voucher, `1` drop)
  7. `escrowTag` (`0` or `sha256_248(escrowId)`)
- **Privacy Guarantee:** `ClaimEvent` emits only `{ nullifier_hash, recipient, amount_per_claim, mode, escrow_tag }`, never the sender address, commitment, or leaf index.

---

## 3. Stellar Ecosystem Tools Used

| Tool | Role in VeilCash | Integration Location |
|---|---|---|
| **ZK on Soroban** (`bn254` + `soroban-poseidon`) | Native on-chain Groth16 verification, depth-16 Poseidon Merkle tree, nullifier registry, and browser proving | `circuits/veilcash_note.circom`, `contracts/veilcash_vault/src/lib.rs`, `web/src/lib/zk/` |
| **Cavos** (with **Passkey Kit** fallback) | Seedless receiver & sender onboarding without seed phrases or browser extensions | `web/src/lib/stellar/cavos.ts`, `web/src/lib/stellar/passkey.ts`, `web/src/components/WalletBar.tsx` |
| **Reflector Oracle (SEP-40)** | Live local-currency reference and value-lock quotes for **TRY, EUR, IDR, CLP, and USD** (Testnet Forex Pulse + CEX/DEX + Mainnet Forex fallback) | `web/src/lib/reflector/oracle.ts`, `contracts/veilcash_vault/src/lib.rs` (`get_oracle_price`) |
| **Trustless Work Escrow** | Optional milestone-gated escrow paired via cryptographic ZK audit/metadata binding (`escrowTag` = `sha256_248(escrowId)` in `NoteMetadata`, `DepositEvent`, and `ClaimEvent`, without on-chain claim locking in `veilcash_vault`; uses Trustless Work Dev API when `NEXT_PUBLIC_TW_API_KEY` is set, or direct `veilcash_escrow` Soroban contract on Testnet) | `contracts/veilcash_escrow/src/lib.rs`, `web/src/lib/escrow/trustless-work.ts`, `web/src/app/escrow/page.tsx` |

---

## 4. Live Stellar Testnet Deployment & Verifiable Proof

All deployments and transactions below are real, executed on **Stellar Testnet** (`Test SDF Network ; September 2015`) and recorded in [`scripts/deployments.json`](scripts/deployments.json).

### Deployed Contracts
| Contract | Contract ID | Optimized WASM | Explorer |
|---|---|---|---|
| `veilcash_vault` | `CAV2Z23YC7VN6VTJYTLRBCS2DB3OOKYZZ6ZEL52FSD3RI5YJPXYUMENK` | 33,952 bytes | [StellarExpert](https://stellar.expert/explorer/testnet/contract/CAV2Z23YC7VN6VTJYTLRBCS2DB3OOKYZZ6ZEL52FSD3RI5YJPXYUMENK) |
| `veilcash_escrow` | `CCEF6TFC3FJ5PAPMNUQTYXO75UHMSG3EYQB2LHYVQZK5BREWWTL2URXL` | 8,423 bytes | [StellarExpert](https://stellar.expert/explorer/testnet/contract/CCEF6TFC3FJ5PAPMNUQTYXO75UHMSG3EYQB2LHYVQZK5BREWWTL2URXL) |
| Testnet USDC SAC | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` | Built-in SAC | [StellarExpert](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| Reflector Testnet Forex | `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` | Ecosystem | [StellarExpert](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) |

### Verifiable End-to-End Transactions (Zero Sender-to-Receiver Link)
| Step | Tx Hash | Verification |
|---|---|---|
| Deposit 1.00 USDC (`veilcash_vault.deposit`) | [`32e713ed...229bbc7`](https://stellar.expert/explorer/testnet/tx/32e713ed4ecdde5e29d08644d82152c0a74ccda58eabf7eebf04d715c229bbc7) | Sender `GA6XUGLV...AWBYDXDG` deposited leaf `#0` |
| ZK Claim 1.00 USDC (`veilcash_vault.claim`) | [`748f2f79...0acf9d37`](https://stellar.expert/explorer/testnet/tx/748f2f7960665d3f58a7e611e5b7340755f947d436d54c7ca916d71f0acf9d37) | Unrelated recipient `GBRMOATM...UITKWW2B`: `0.00 -> 1.00 USDC`, `nullifierUsedOnChain: true` |
| Escrow Initialize (`veilcash_escrow`) | [`52e94bc3...35d59ce7`](https://stellar.expert/explorer/testnet/tx/52e94bc33084cdea71234be65cdfdf9fdb893a5bd2b9a424aebf85bc35d59ce7) | `0.20 USDC` milestone initialized |
| Escrow Fund | [`765d4724...e5af815`](https://stellar.expert/explorer/testnet/tx/765d472490eb81b8dec9ad65a1b0ea3fa5e929a025fcd5487751e4765e5af815) | Funded on-chain |
| Escrow Mark Delivered | [`03a279e9...decaaaf`](https://stellar.expert/explorer/testnet/tx/03a279e91dbec4c70e4b158d09c1dafc7e6a92c84d8c9455a0ce70090decaaaf) | Status updated to `delivered` |
| Escrow Approve Milestone | [`e32ff596...66ebe99`](https://stellar.expert/explorer/testnet/tx/e32ff59694a352d3c8f458468fb4b072cc8ddf055515b0a8c1bbc205f66ebe99) | Approved by approver |
| Escrow Release Funds | [`096eef76...8149ce`](https://stellar.expert/explorer/testnet/tx/096eef76232612ebb47d55ec9f72d10a8719d4439b6d426a2c9700a7a28149ce) | Released `0.20 USDC` to service provider |

- **Live Reflector Testnet EUR Quote:** `107040000000000` (14 decimals = `$1.0704 / EUR`).

---

## 5. Repository Structure

```text
C:\DATA\VeilCash
├── circuits/              # Circom 2.2.3 (pragma circom 2.1.6) BN254 Groth16 circuit, proving keys, tests
├── contracts/
│   ├── veilcash_vault/    # Soroban Groth16 ZK vault + depth-16 Poseidon Merkle tree
│   └── veilcash_escrow/   # Direct Soroban single-release milestone escrow
├── scripts/
│   ├── deploy-testnet.mjs # Automated Testnet deploy, deposit, ZK claim & escrow proof
│   └── deployments.json   # Verified contract IDs and transaction hashes
├── web/                   # Next.js 16 static export for Cloudflare Pages (`web/out`)
│   ├── public/circuits/   # Browser ZK proving artifacts (.wasm, .zkey, vk.json)
│   └── src/
│       ├── app/           # /, /create, /claim, /escrow, /verify
│       ├── components/    # BanknoteCard, WalletBar, ComplianceReceiptCard
│       └── lib/           # ZK prover, Merkle, Cavos/Passkey, Reflector, Escrow, Receipt
├── tests/e2e/             # Playwright opaque-box E2E test suite
├── .design-skills/        # Downloaded anti-slop UI skills & DESIGN_SYSTEM.md
└── wrangler.toml          # Cloudflare Pages config (`pages_build_output_dir = "web/out"`)
```

---

## 6. Local Development & Verification

### Prerequisites
- Node.js 20+
- Rust + `wasm32v1-none` target + `stellar-cli 30.0.0+` (for rebuilding Soroban contracts)

### Run the Web App Locally
```bash
npm --prefix web install
cp web/.env.example web/.env.local
# Default Testnet contract IDs are pre-populated as fallbacks in web/src/lib/stellar/constants.ts
npm run dev
```
Open `http://localhost:3000`.

### Run Checks & Tests
```bash
# 1. Web typecheck, lint, unit tests, and Cloudflare Pages static export build
npm run typecheck
npm run lint
npm run test:unit
npm run build

# 2. Soroban Rust unit & integration tests (in WSL/Linux)
cd contracts
cargo test --release

# 3. Circom circuit verification
npm --prefix circuits test

# 4. Playwright E2E verification against built web/out
cd tests/e2e
npx playwright test tests/tier1/f09-cloudflare-static.spec.ts tests/tier1/f06-compliance-receipt.spec.ts tests/tier1/f07-reflector-fx.spec.ts tests/tier1/f10-testnet-verification.spec.ts
```

---

## 7. Deploying to Cloudflare Pages (`veilcash.pro`)

VeilCash is built exclusively as a static Next.js export (`output: 'export'`, `images: { unoptimized: true }`, zero Vercel dependencies or configs) configured in [`wrangler.toml`](wrangler.toml) with `pages_build_output_dir = "web/out"`.

### Option A: Deploy via Wrangler CLI
```bash
npm run build
npx wrangler login
npm run pages:deploy
```

### Option B: Deploy via Cloudflare Pages Git Integration
1. Connect this GitHub repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages**.
2. Set:
   - **Build command:** `npm --prefix web install && npm --prefix web run build`
   - **Build output directory:** `web/out`
3. (Optional) Add environment variables from `web/.env.example` (`NEXT_PUBLIC_CAVOS_APP_ID`, `NEXT_PUBLIC_TW_API_KEY`, etc.).
4. Attach custom domain **`veilcash.pro`** under **Custom domains**.

---

## 8. Design System Attribution

The UI strictly follows [`DESIGN_SYSTEM.md`](.design-skills/DESIGN_SYSTEM.md) (*Warm Paper* `#F7F4EE` + *Security Emerald* `#0B6E4F`, `Instrument Sans` / `Newsreader` / `JetBrains Mono`, no purple gradients, no glassmorphism, crisp `@media print` bearer banknotes), synthesized from the downloaded guidelines in `.design-skills/`:
- `anthropics/skills` (`frontend-design`)
- `heydamir/unslop` (CC BY 4.0 credit to Damir Sokolovsky)
- `nextlevelbuilder/ui-ux-pro-max-skill`
- `ibelick/skills` (`baseline-ui`, `fixing-accessibility`, `fixing-motion-performance`)

---

## 9. License

MIT
