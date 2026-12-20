import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import {
  BN254_FR_MODULUS,
  MERKLE_DEPTH,
  PoseidonMerkleTree,
  buildCircuitInput,
  computeCommitment,
  computeMerkleZeros,
  computeViewingTag,
  frToBe32Hex,
  g1PointToSorobanHex,
  g2PointToSorobanHex,
  poseidonHash,
  sha256_248,
} from "../test/helpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CIRCUITS_DIR = path.resolve(__dirname, "..");
const BUILD_DIR = path.join(CIRCUITS_DIR, "build");

const wasmPath = path.join(BUILD_DIR, "veilcash_note_js", "veilcash_note.wasm");
const zkeyPath = path.join(BUILD_DIR, "veilcash_note_final.zkey");
const vkPath = path.join(BUILD_DIR, "verification_key.json");
const vkSorobanPath = path.join(BUILD_DIR, "vk_soroban.json");
const sampleVectorPath = path.join(BUILD_DIR, "sample_proof_vector.json");

const vk = JSON.parse(readFileSync(vkPath, "utf8"));

if (vk.nPublic !== 7 || vk.IC.length !== 8) {
  throw new Error(`Unexpected VK dimensions: nPublic=${vk.nPublic}, IC=${vk.IC.length}`);
}

// Keep all points un-negated (positive) to match stellar/soroban-examples bn254_verifier
const vkSoroban = {
  protocol: vk.protocol,
  curve: "bn254",
  nPublic: vk.nPublic,
  alpha: g1PointToSorobanHex(vk.vk_alpha_1),
  beta: g2PointToSorobanHex(vk.vk_beta_2),
  gamma: g2PointToSorobanHex(vk.vk_gamma_2),
  delta: g2PointToSorobanHex(vk.vk_delta_2),
  ic: vk.IC.map(g1PointToSorobanHex),
};

writeFileSync(vkSorobanPath, JSON.stringify(vkSoroban, null, 2) + "\n", "utf8");
console.log(`[export] Wrote ${vkSorobanPath} (ic=${vkSoroban.ic.length})`);

// Deterministic sample voucher witness for Rust/Soroban integration verification
const recipientAddress = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const recipientSha = sha256_248(recipientAddress);
const secret = 1234567890123456789012345678901234567890n;
const amountPerClaim = 10_000_000n; // 1.0000000 USDC (7 decimals)
const totalClaims = 1n;
const claimIndex = 0n;
const modeTag = 0n;
const escrowTag = 0n;

const commitment = await computeCommitment({
  secret,
  amountPerClaim,
  totalClaims,
  modeTag,
  escrowTag,
});
const viewingTag = await computeViewingTag(secret);

const tree = await PoseidonMerkleTree.create(MERKLE_DEPTH);
const emptyRoot = tree.root;
const leafIndex = await tree.insert(commitment);
const rootAfterInsert = tree.root;

const circuitInput = await buildCircuitInput({
  tree,
  leafIndex,
  secret,
  claimIndex,
  recipientHash: recipientSha.value,
  amountPerClaim,
  totalClaims,
  modeTag,
  escrowTag,
});

const { proof, publicSignals } = await snarkjs.groth16.fullProve(
  circuitInput,
  wasmPath,
  zkeyPath
);

const ok = await snarkjs.groth16.verify(vk, publicSignals, proof);
if (!ok) {
  throw new Error("Generated sample proof failed snarkjs verification!");
}

const publicSignalsHex = publicSignals.map((s) => frToBe32Hex(BigInt(s)));
const zeros = await computeMerkleZeros(MERKLE_DEPTH);

const sampleVector = {
  curve: "bn254",
  bn254FrModulusHex: BN254_FR_MODULUS.toString(16).padStart(64, "0"),
  proof: {
    a: g1PointToSorobanHex(proof.pi_a),
    b: g2PointToSorobanHex(proof.pi_b),
    c: g1PointToSorobanHex(proof.pi_c),
  },
  publicSignals,
  publicSignalsHex,
  namedSignals: {
    root: { dec: publicSignals[0], hex: publicSignalsHex[0] },
    nullifierHash: { dec: publicSignals[1], hex: publicSignalsHex[1] },
    recipientHash: { dec: publicSignals[2], hex: publicSignalsHex[2] },
    amountPerClaim: { dec: publicSignals[3], hex: publicSignalsHex[3] },
    totalClaims: { dec: publicSignals[4], hex: publicSignalsHex[4] },
    modeTag: { dec: publicSignals[5], hex: publicSignalsHex[5] },
    escrowTag: { dec: publicSignals[6], hex: publicSignalsHex[6] },
  },
  recipientAddress,
  sha256_248: {
    input: recipientAddress,
    fullSha256Hex: recipientSha.fullHex,
    truncatedHex: recipientSha.truncatedHex,
    fieldDecimal: recipientSha.value.toString(),
  },
  secret: {
    dec: secret.toString(),
    hex: frToBe32Hex(secret),
  },
  commitment: {
    dec: commitment.toString(),
    hex: frToBe32Hex(commitment),
  },
  viewingTag: {
    dec: viewingTag.toString(),
    hex: frToBe32Hex(viewingTag),
  },
  merkle: {
    depth: MERKLE_DEPTH,
    leafIndex,
    zeroLeaf: "0",
    emptyRoot: {
      dec: emptyRoot.toString(),
      hex: frToBe32Hex(emptyRoot),
    },
    rootAfterInsert: {
      dec: rootAfterInsert.toString(),
      hex: frToBe32Hex(rootAfterInsert),
    },
    zerosHex: zeros.map(frToBe32Hex),
    pathElements: circuitInput.pathElements,
    pathIndices: circuitInput.pathIndices,
  },
  poseidonVectors: {
    t3_1_2: frToBe32Hex(await poseidonHash([1n, 2n])),
    t3_3_4: frToBe32Hex(await poseidonHash([3n, 4n])),
    t6_1_2_3_4_5: frToBe32Hex(await poseidonHash([1n, 2n, 3n, 4n, 5n])),
  },
};

writeFileSync(sampleVectorPath, JSON.stringify(sampleVector, null, 2) + "\n", "utf8");
console.log(`[export] Wrote ${sampleVectorPath} (snarkjs verify = ${ok})`);

process.exit(0);
