"use client";

import { buildComplianceReceipt, type ComplianceReceipt } from "./compliance/receipt";
import { computeEscrowTag, VeilCashEscrowClient } from "./escrow/trustless-work";
import { VeilCashVaultClient, type NoteMetadata, type VaultSigner } from "./stellar/vault";
import { bytes32BEToFr, frToHex, randomFr } from "./zk/field";
import { PoseidonMerkleTree } from "./zk/merkle";
import {
  MAX_TOTAL_CLAIMS,
  decodeNoteLink,
  encodeNoteLink,
  type DecodedNotePayload,
  type NoteMode,
  type SupportedCurrency,
} from "./zk/note-link";
import { computeCommitment, computeNullifier, generateNoteProof } from "./zk/prover";

export const STROOPS_PER_USDC = 10_000_000n;
export const MAX_AMOUNT_PER_CLAIM_STROOPS = (1n << 64n) - 1n;
export const MAX_TOTAL_AMOUNT_STROOPS = (1n << 127n) - 1n;
const DEPOSIT_TX_STORAGE_PREFIX = "veilcash:deposit-tx:";

export function usdcToStroops(
  amount: string,
  maxStroops: bigint = MAX_AMOUNT_PER_CLAIM_STROOPS,
): bigint {
  const trimmed = amount.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    throw new RangeError("Enter an amount with up to 7 decimals");
  }
  const [whole, frac = ""] = trimmed.split(".");
  const stroops = BigInt(whole) * STROOPS_PER_USDC + BigInt(frac.padEnd(7, "0"));
  if (stroops > maxStroops) {
    throw new RangeError(
      `Amount exceeds the maximum stroops limit (${stroopsToUsdc(maxStroops, 7)} USDC)`,
    );
  }
  return stroops;
}

export function stroopsToUsdc(stroops: bigint, decimals = 2): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / STROOPS_PER_USDC;
  const frac = (abs % STROOPS_PER_USDC).toString().padStart(7, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole.toString()}${decimals > 0 ? `.${frac}` : ""}`;
}

export function storeDepositTxHash(commitment: bigint, txHash: string): void {
  if (typeof window === "undefined" || !window.localStorage || !txHash) return;
  try {
    window.localStorage.setItem(`${DEPOSIT_TX_STORAGE_PREFIX}${frToHex(commitment)}`, txHash);
  } catch {
    // Ignore storage quota errors
  }
}

export function lookupDepositTxHash(commitment: bigint): string {
  if (typeof window === "undefined" || !window.localStorage) return "";
  try {
    return window.localStorage.getItem(`${DEPOSIT_TX_STORAGE_PREFIX}${frToHex(commitment)}`) ?? "";
  } catch {
    return "";
  }
}

export interface CreateNoteInput {
  amountPerClaimUsdc: string;
  totalClaims: number;
  currency: SupportedCurrency;
  localAmount: string;
  escrowId: string;
  memo: string;
}

export interface CreatedNote {
  link: string;
  payload: DecodedNotePayload;
  depositTxHash: string;
  totalStroops: bigint;
}

export type ProgressFn = (step: string) => void;

export async function createCashNote(
  signer: VaultSigner,
  input: CreateNoteInput,
  onProgress: ProgressFn = () => {},
  vault = new VeilCashVaultClient(),
): Promise<CreatedNote> {
  const amountPerClaim = usdcToStroops(input.amountPerClaimUsdc, MAX_AMOUNT_PER_CLAIM_STROOPS);
  if (amountPerClaim <= 0n) throw new RangeError("Amount must be greater than zero");
  if (amountPerClaim > MAX_AMOUNT_PER_CLAIM_STROOPS) {
    throw new RangeError("Amount per claim exceeds the 64-bit maximum stroops limit (< 2^64).");
  }
  if (
    !Number.isInteger(input.totalClaims) ||
    input.totalClaims < 1 ||
    input.totalClaims > MAX_TOTAL_CLAIMS
  ) {
    throw new RangeError(
      `totalClaims must be an integer between 1 and maximum limit of ${MAX_TOTAL_CLAIMS}.`,
    );
  }
  const totalClaims = input.totalClaims;
  const mode: NoteMode = totalClaims > 1 ? 1 : 0;
  const escrowId = input.escrowId.trim();
  const escrowTag = computeEscrowTag(escrowId);
  const totalStroops = amountPerClaim * BigInt(totalClaims);
  if (totalStroops > MAX_TOTAL_AMOUNT_STROOPS) {
    throw new RangeError("Total deposit amount exceeds Soroban i128 maximum limit.");
  }

  onProgress("Generating note secret in this browser");
  const secret = randomFr();
  const commitment = await computeCommitment(secret, amountPerClaim, totalClaims, mode, escrowTag);

  onProgress("Depositing USDC into the Soroban vault");
  const { leafIndex, txHash } = await vault.deposit(signer, {
    from: signer.address,
    commitment,
    totalAmountStroops: totalStroops,
    totalClaims,
    mode,
    escrowTag,
  });

  storeDepositTxHash(commitment, txHash);

  const base =
    typeof window !== "undefined" ? `${window.location.origin}/claim/` : undefined;
  const link = encodeNoteLink(
    {
      secret,
      commitment,
      leafIndex,
      amountPerClaimStroops: amountPerClaim,
      totalClaims,
      mode,
      currency: input.currency,
      localAmount: input.localAmount,
      escrowId,
      memo: input.memo,
    },
    base,
  );
  return { link, payload: decodeNoteLink(link), depositTxHash: txHash, totalStroops };
}

export interface NoteStatus {
  payload: DecodedNotePayload;
  onChain: boolean;
  metadata: NoteMetadata | null;
  claimed: number;
  remaining: number;
  slotUsed: boolean[];
  nextClaimIndex: number | null;
  escrowState: Record<string, unknown> | null;
  depositTxHash: string;
}

export async function inspectNote(
  link: string,
  vault = new VeilCashVaultClient(),
): Promise<NoteStatus> {
  const payload = decodeNoteLink(link);
  const escrowTag = computeEscrowTag(payload.escrowId);
  const recomputed = await computeCommitment(
    payload.secret,
    payload.amountPerClaimStroops,
    payload.totalClaims,
    payload.mode,
    escrowTag,
  );
  if (recomputed !== payload.commitment) {
    throw new Error("This link has been altered: the commitment does not match the secret");
  }
  const metadata = await vault.getNoteMetadata(payload.commitment);
  const slotUsed: boolean[] = [];
  let claimed = 0;
  let nextClaimIndex: number | null = null;
  for (let i = 0; i < payload.totalClaims; i++) {
    const nf = await computeNullifier(payload.secret, i);
    const used = await vault.isNullifierUsed(nf);
    slotUsed.push(used);
    if (used) claimed++;
    else if (nextClaimIndex === null) nextClaimIndex = i;
  }

  let escrowState: Record<string, unknown> | null = null;
  if (payload.escrowId) {
    try {
      const escrowClient = new VeilCashEscrowClient();
      escrowState = await escrowClient.getEscrow(payload.escrowId);
    } catch {
      escrowState = null;
    }
  }

  return {
    payload,
    onChain: metadata !== null,
    metadata,
    claimed,
    remaining: payload.totalClaims - claimed,
    slotUsed,
    nextClaimIndex,
    escrowState,
    depositTxHash: lookupDepositTxHash(payload.commitment),
  };
}

export interface ClaimResult {
  claimTxHash: string;
  receipt: ComplianceReceipt;
  claimIndex: number;
}

export async function claimCashNote(
  link: string,
  recipient: string,
  submitter: VaultSigner,
  onProgress: ProgressFn = () => {},
  vault = new VeilCashVaultClient(),
  requestedClaimIndex?: number,
): Promise<ClaimResult> {
  onProgress("Checking the note against the vault");
  const status = await inspectNote(link, vault);
  const { payload } = status;
  if (!status.onChain) throw new Error("This note was never deposited on Stellar Testnet");
  if (status.nextClaimIndex === null) {
    throw new Error(
      payload.mode === 1 ? "Every slot in this drop has been claimed" : "This note was already claimed",
    );
  }

  let claimIndex = status.nextClaimIndex;
  if (requestedClaimIndex !== undefined) {
    if (
      !Number.isInteger(requestedClaimIndex) ||
      requestedClaimIndex < 0 ||
      requestedClaimIndex >= payload.totalClaims
    ) {
      throw new RangeError(`Slot index must be between 0 and ${payload.totalClaims - 1}`);
    }
    if (status.slotUsed[requestedClaimIndex]) {
      throw new Error(`Slot #${requestedClaimIndex} was already claimed`);
    }
    claimIndex = requestedClaimIndex;
  }

  const escrowTag = computeEscrowTag(payload.escrowId);

  onProgress("Rebuilding the Poseidon Merkle tree from on-chain leaves");
  const leaves = (await vault.getAllLeaves()).map((b) => bytes32BEToFr(b));
  if (leaves[payload.leafIndex] !== payload.commitment) {
    throw new Error("Leaf index in the link does not match the vault");
  }
  const tree = await PoseidonMerkleTree.create(leaves);
  const merkleProof = await tree.getProof(payload.leafIndex);
  const onChainRoot = bytes32BEToFr(await vault.getMerkleRoot());
  if (merkleProof.root !== onChainRoot) {
    throw new Error("Local Merkle root does not match the vault. Retry in a few seconds");
  }

  onProgress("Generating the Groth16 zero-knowledge proof in your browser");
  const generated = await generateNoteProof({
    secret: payload.secret,
    claimIndex,
    merkleProof,
    recipientAddress: recipient,
    amountPerClaimStroops: payload.amountPerClaimStroops,
    totalClaims: payload.totalClaims,
    mode: payload.mode,
    escrowTag,
  });

  onProgress("Verifying the proof on Soroban and settling USDC");
  const { txHash } = await vault.claim(submitter, {
    proof: generated.sorobanProof,
    root: merkleProof.root,
    nullifierHash: generated.nullifierHash,
    recipient,
    amountPerClaimStroops: payload.amountPerClaimStroops,
    totalClaims: payload.totalClaims,
    mode: payload.mode,
    escrowTag,
  });

  const receipt = await buildComplianceReceipt({
    secret: payload.secret,
    noteCommitment: payload.commitment,
    nullifierHash: generated.nullifierHash,
    merkleRoot: merkleProof.root,
    amountStroops: payload.amountPerClaimStroops,
    totalClaims: payload.totalClaims,
    claimIndex,
    localCurrency: payload.currency,
    localAmount: payload.localAmount,
    mode: payload.mode,
    recipient,
    depositTxHash: status.depositTxHash,
    claimTxHash: txHash,
    escrowId: payload.escrowId,
    contractId: vault.contractId,
  });
  return { claimTxHash: txHash, receipt, claimIndex };
}
