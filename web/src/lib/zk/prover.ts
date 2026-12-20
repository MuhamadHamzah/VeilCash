import type { Groth16Proof, Groth16VerificationKey } from "snarkjs";
import { CIRCUIT_VK_PATH, CIRCUIT_WASM_PATH, CIRCUIT_ZKEY_PATH } from "../stellar/constants";
import {
  assertFq,
  fqToBytes32BE,
  frToBytes32BE,
  poseidonHash,
  sha256_248,
  toFq,
  toFr,
} from "./field";
import { MERKLE_DEPTH, type MerkleProof } from "./merkle";
import type { NoteMode } from "./note-link";

export interface SorobanGroth16Proof {
  /** 64-byte big-endian G1 point (x || y) */
  a: Uint8Array;
  /** 128-byte big-endian G2 point (x_c1 || x_c0 || y_c1 || y_c0) */
  b: Uint8Array;
  /** 64-byte big-endian G1 point (x || y) */
  c: Uint8Array;
}

export interface GenerateNoteProofParams {
  secret: bigint;
  claimIndex: number;
  merkleProof: MerkleProof;
  recipientAddress: string;
  amountPerClaimStroops: bigint;
  totalClaims: number;
  mode: NoteMode;
  escrowTag: bigint;
}

export interface GeneratedNoteProof {
  proof: Groth16Proof;
  publicSignals: string[];
  sorobanProof: SorobanGroth16Proof;
  sorobanSignals: Uint8Array[];
  nullifierHash: bigint;
  recipientHash: bigint;
}

export interface CircuitArtifactLocations {
  wasm: string | Uint8Array;
  zkey: string | Uint8Array;
}

export const EXPECTED_PUBLIC_SIGNAL_COUNT = 7;

export async function computeCommitment(
  secret: bigint,
  amountPerClaim: bigint,
  totalClaims: number | bigint,
  modeTag: NoteMode | bigint,
  escrowTag: bigint,
): Promise<bigint> {
  return poseidonHash([
    toFr(secret),
    toFr(amountPerClaim),
    toFr(totalClaims),
    toFr(modeTag),
    toFr(escrowTag),
  ]);
}

export async function computeNullifier(
  secret: bigint,
  claimIndex: number | bigint,
): Promise<bigint> {
  return poseidonHash([toFr(secret), toFr(claimIndex)]);
}

export async function computeViewingTag(secret: bigint): Promise<bigint> {
  return poseidonHash([toFr(secret), 999n]);
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Serializes a snarkjs Groth16 BN254 proof to Soroban's host ABI format:
 * - G1 (a, c): 64 bytes big-endian (be32(x) || be32(y))
 * - G2 (b): 128 bytes big-endian (be32(x_c1) || be32(x_c0) || be32(y_c1) || be32(y_c0))
 *   Note: snarkjs outputs pi_b as [[x_c0, x_c1], [y_c0, y_c1], ["1", "0"]], so c0/c1 MUST be swapped!
 */
export function serializeProofForSoroban(proof: Groth16Proof): SorobanGroth16Proof {
  const ax = assertFq(toFq(proof.pi_a[0]), "pi_a[0]");
  const ay = assertFq(toFq(proof.pi_a[1]), "pi_a[1]");
  const a = concatBytes([fqToBytes32BE(ax), fqToBytes32BE(ay)]);

  const bx0 = assertFq(toFq(proof.pi_b[0][0]), "pi_b[0][0]");
  const bx1 = assertFq(toFq(proof.pi_b[0][1]), "pi_b[0][1]");
  const by0 = assertFq(toFq(proof.pi_b[1][0]), "pi_b[1][0]");
  const by1 = assertFq(toFq(proof.pi_b[1][1]), "pi_b[1][1]");
  const b = concatBytes([
    fqToBytes32BE(bx1),
    fqToBytes32BE(bx0),
    fqToBytes32BE(by1),
    fqToBytes32BE(by0),
  ]);

  const cx = assertFq(toFq(proof.pi_c[0]), "pi_c[0]");
  const cy = assertFq(toFq(proof.pi_c[1]), "pi_c[1]");
  const c = concatBytes([fqToBytes32BE(cx), fqToBytes32BE(cy)]);

  return { a, b, c };
}

/**
 * Serializes the 7 public signals in exact circuit order:
 * [0] root, [1] nullifierHash, [2] recipientHash, [3] amountPerClaim, [4] totalClaims, [5] modeTag, [6] escrowTag
 */
export function serializePublicSignalsForSoroban(
  publicSignals: Array<string | bigint | number>,
): Uint8Array[] {
  if (publicSignals.length !== EXPECTED_PUBLIC_SIGNAL_COUNT) {
    throw new RangeError(
      `Expected ${EXPECTED_PUBLIC_SIGNAL_COUNT} public signals, got ${publicSignals.length}.`,
    );
  }
  return publicSignals.map((sig) => frToBytes32BE(toFr(sig)));
}

export async function buildCircuitInputs(params: GenerateNoteProofParams) {
  if (params.mode !== 0 && params.mode !== 1) {
    throw new RangeError(`Invalid mode ${String(params.mode)}: expected 0 (voucher) or 1 (drop).`);
  }
  if (!Number.isInteger(params.totalClaims) || params.totalClaims < 1) {
    throw new RangeError(`totalClaims must be a positive integer, got ${params.totalClaims}.`);
  }
  if (params.mode === 0 && params.totalClaims !== 1) {
    throw new RangeError(`Mode 0 (1-on-1 voucher) requires totalClaims === 1, got ${params.totalClaims}.`);
  }
  if (params.mode === 1 && params.totalClaims < 2) {
    throw new RangeError(`Mode 1 (multi-claim drop) requires totalClaims >= 2, got ${params.totalClaims}.`);
  }
  if (
    params.merkleProof.pathElements.length !== MERKLE_DEPTH ||
    params.merkleProof.pathIndices.length !== MERKLE_DEPTH
  ) {
    throw new RangeError(`Merkle proof must have depth ${MERKLE_DEPTH}.`);
  }
  if (!Number.isInteger(params.claimIndex) || params.claimIndex < 0 || params.claimIndex >= params.totalClaims) {
    throw new RangeError(`claimIndex ${params.claimIndex} out of range [0, ${params.totalClaims}).`);
  }

  const secret = toFr(params.secret);
  const amountPerClaim = toFr(params.amountPerClaimStroops);
  const totalClaims = toFr(params.totalClaims);
  const modeTag = toFr(params.mode);
  const escrowTag = toFr(params.escrowTag);
  const root = toFr(params.merkleProof.root);
  const recipientHash = sha256_248(params.recipientAddress);
  const nullifierHash = await computeNullifier(secret, params.claimIndex);

  return {
    nullifierHash,
    recipientHash,
    signals: {
      root: root.toString(10),
      nullifierHash: nullifierHash.toString(10),
      recipientHash: recipientHash.toString(10),
      amountPerClaim: amountPerClaim.toString(10),
      totalClaims: totalClaims.toString(10),
      modeTag: modeTag.toString(10),
      escrowTag: escrowTag.toString(10),
      secret: secret.toString(10),
      claimIndex: String(params.claimIndex),
      pathElements: params.merkleProof.pathElements.map((x) => toFr(x).toString(10)),
      pathIndices: params.merkleProof.pathIndices.map((idx) => String(idx)),
    },
  };
}

/**
 * Generates a BN254 Groth16 proof via snarkjs.
 * In browsers, omits `artifacts` to fetch `/circuits/veilcash_note.wasm` and `/circuits/veilcash_note_final.zkey`.
 */
export async function generateNoteProof(
  params: GenerateNoteProofParams,
  artifacts: CircuitArtifactLocations = {
    wasm: CIRCUIT_WASM_PATH,
    zkey: CIRCUIT_ZKEY_PATH,
  },
): Promise<GeneratedNoteProof> {
  if (typeof window === "undefined" && typeof artifacts.wasm === "string" && artifacts.wasm.startsWith("/")) {
    throw new Error(
      "generateNoteProof requires browser execution or explicit filesystem/Uint8Array artifacts in Node.",
    );
  }

  const { nullifierHash, recipientHash, signals } = await buildCircuitInputs(params);
  const snarkjs = await import("snarkjs");
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    signals,
    artifacts.wasm,
    artifacts.zkey,
  );

  return {
    proof,
    publicSignals,
    sorobanProof: serializeProofForSoroban(proof),
    sorobanSignals: serializePublicSignalsForSoroban(publicSignals),
    nullifierHash,
    recipientHash,
  };
}

export async function verifyProofLocally(
  vKey: Groth16VerificationKey | Record<string, unknown> | undefined,
  publicSignals: Array<string | bigint | number>,
  proof: Groth16Proof,
): Promise<boolean> {
  let resolvedVk = vKey;
  if (!resolvedVk) {
    if (typeof fetch === "undefined") {
      throw new Error("Verification key is required when fetch is unavailable.");
    }
    const resp = await fetch(CIRCUIT_VK_PATH);
    if (!resp.ok) {
      throw new Error(`Failed to load verification key from ${CIRCUIT_VK_PATH} (${resp.status}).`);
    }
    resolvedVk = (await resp.json()) as Groth16VerificationKey;
  }

  const snarkjs = await import("snarkjs");
  return snarkjs.groth16.verify(resolvedVk, publicSignals, proof);
}
