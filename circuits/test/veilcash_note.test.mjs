import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";
import {
  BN254_FR_MODULUS,
  MERKLE_DEPTH,
  PoseidonMerkleTree,
  buildCircuitInput,
  computeCommitment,
  computeMerkleZeros,
  computeNullifierHash,
  computeViewingTag,
  escrowIdToTag,
  frToBe32Hex,
  poseidonHash,
  sha256_248,
} from "./helpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, "../build");
const WASM_PATH = path.join(BUILD_DIR, "veilcash_note_js", "veilcash_note.wasm");
const ZKEY_PATH = path.join(BUILD_DIR, "veilcash_note_final.zkey");
const VK_PATH = path.join(BUILD_DIR, "verification_key.json");
const VK_SOROBAN_PATH = path.join(BUILD_DIR, "vk_soroban.json");
const SAMPLE_VECTOR_PATH = path.join(BUILD_DIR, "sample_proof_vector.json");

const vk = JSON.parse(readFileSync(VK_PATH, "utf8"));

describe("VeilCash Circom ZK Circuit & Soroban Vectors", () => {
  after(async () => {
    await globalThis.curve_bn128?.terminate?.();
  });

  it("matches soroban-poseidon cross-implementation vectors and depth-16 zero-leaf Merkle root", async () => {
    const h12 = frToBe32Hex(await poseidonHash([1n, 2n]));
    const h34 = frToBe32Hex(await poseidonHash([3n, 4n]));
    const h12345 = frToBe32Hex(await poseidonHash([1n, 2n, 3n, 4n, 5n]));

    assert.equal(
      h12,
      "115cc0f5e7d690413df64c6b9662e9cf2a3617f2743245519e19607a4417189a"
    );
    assert.equal(
      h34,
      "20a3af0435914ccd84b806164531b0cd36e37d4efb93efab76913a93e1f30996"
    );
    assert.equal(
      h12345,
      "0dab9449e4a1398a15224c0b15a49d598b2174d305a316c918125f8feeb123c0"
    );

    const zeros = await computeMerkleZeros(MERKLE_DEPTH);
    assert.equal(zeros.length, MERKLE_DEPTH + 1);
    assert.equal(zeros[0], 0n);
    assert.notEqual(zeros[1], 0n);

    const emptyTree = await PoseidonMerkleTree.create(MERKLE_DEPTH);
    assert.equal(emptyTree.root, zeros[MERKLE_DEPTH]);
  });

  it("proves and verifies a 1-on-1 private voucher (totalClaims=1, claimIndex=0, modeTag=0) with exact 0..6 publicSignals order", async () => {
    const secret = 98765432109876543210987654321n;
    const amountPerClaim = 25_000_000n; // 2.5 USDC
    const totalClaims = 1n;
    const claimIndex = 0n;
    const modeTag = 0n;
    const escrowTag = 0n;
    const recipientHash = sha256_248("GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR").value;

    const commitment = await computeCommitment({
      secret,
      amountPerClaim,
      totalClaims,
      modeTag,
      escrowTag,
    });
    const tree = await PoseidonMerkleTree.create(MERKLE_DEPTH);
    const leafIndex = await tree.insert(commitment);

    const input = await buildCircuitInput({
      tree,
      leafIndex,
      secret,
      claimIndex,
      recipientHash,
      amountPerClaim,
      totalClaims,
      modeTag,
      escrowTag,
    });

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      input,
      WASM_PATH,
      ZKEY_PATH
    );

    assert.equal(publicSignals.length, 7);
    assert.equal(publicSignals[0], input.root);
    assert.equal(publicSignals[1], input.nullifierHash);
    assert.equal(publicSignals[2], input.recipientHash);
    assert.equal(publicSignals[3], amountPerClaim.toString());
    assert.equal(publicSignals[4], totalClaims.toString());
    assert.equal(publicSignals[5], modeTag.toString());
    assert.equal(publicSignals[6], escrowTag.toString());

    const verified = await snarkjs.groth16.verify(vk, publicSignals, proof);
    assert.equal(verified, true);
  });

  it("proves and verifies a multi-claim drop (totalClaims=3, claimIndex=0,1,2, modeTag=1) with 3 distinct nullifiers", async () => {
    const secret = 555666777888999000111222333n;
    const amountPerClaim = 5_000_000n; // 0.5 USDC per slot
    const totalClaims = 3n;
    const modeTag = 1n;
    const escrowTag = 0n;

    const commitment = await computeCommitment({
      secret,
      amountPerClaim,
      totalClaims,
      modeTag,
      escrowTag,
    });
    const tree = await PoseidonMerkleTree.create(MERKLE_DEPTH);
    await tree.insert(111n); // prior deposit at leaf 0 so pathIndices[0] = 1 is also exercised
    const leafIndex = await tree.insert(commitment);

    const seenNullifiers = new Set();
    const recipients = [
      "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
      "GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR",
      "GCZJM35NKGVK47BB4SPBDV25477PZYIYPVVG453LPYFNXLS3FGHDXOCM",
    ];

    for (let slot = 0n; slot < totalClaims; slot++) {
      const recipientHash = sha256_248(recipients[Number(slot)]).value;
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: slot,
        recipientHash,
        amountPerClaim,
        totalClaims,
        modeTag,
        escrowTag,
      });

      const { proof, publicSignals } = await snarkjs.groth16.fullProve(
        input,
        WASM_PATH,
        ZKEY_PATH
      );
      const verified = await snarkjs.groth16.verify(vk, publicSignals, proof);
      assert.equal(verified, true);
      assert.equal(publicSignals[4], "3");
      assert.equal(publicSignals[5], "1");
      seenNullifiers.add(publicSignals[1]);
    }

    assert.equal(seenNullifiers.size, 3);
  });

  it("proves and verifies an escrow-locked note (escrowTag != 0) and rejects tampered public signals", async () => {
    const secret = 42424242424242424242n;
    const amountPerClaim = 100_000_000n; // 10 USDC
    const totalClaims = 1n;
    const claimIndex = 0n;
    const modeTag = 0n;
    const escrowTag = escrowIdToTag("escrow-milestone-alpha-001");
    assert.notEqual(escrowTag, 0n);
    assert.ok(escrowTag < BN254_FR_MODULUS);

    const recipientHash = sha256_248("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7").value;
    const commitment = await computeCommitment({
      secret,
      amountPerClaim,
      totalClaims,
      modeTag,
      escrowTag,
    });
    const tree = await PoseidonMerkleTree.create(MERKLE_DEPTH);
    const leafIndex = await tree.insert(commitment);

    const input = await buildCircuitInput({
      tree,
      leafIndex,
      secret,
      claimIndex,
      recipientHash,
      amountPerClaim,
      totalClaims,
      modeTag,
      escrowTag,
    });

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      input,
      WASM_PATH,
      ZKEY_PATH
    );
    assert.equal(await snarkjs.groth16.verify(vk, publicSignals, proof), true);

    // Wrong recipientHash (front-running attempt)
    const badRecipient = [...publicSignals];
    badRecipient[2] = sha256_248("GBDEVU63Y6NTHJQQZIKVTC23NWLQVP3WJ2RI2OTSJTNYOIGICST6DUXR").value.toString();
    assert.equal(await snarkjs.groth16.verify(vk, badRecipient, proof), false);

    // Tampered root
    const badRoot = [...publicSignals];
    badRoot[0] = (BigInt(badRoot[0]) + 1n).toString();
    assert.equal(await snarkjs.groth16.verify(vk, badRoot, proof), false);

    // Tampered nullifierHash
    const badNullifier = [...publicSignals];
    badNullifier[1] = (BigInt(badNullifier[1]) + 1n).toString();
    assert.equal(await snarkjs.groth16.verify(vk, badNullifier, proof), false);

    // Tampered amountPerClaim
    const badAmount = [...publicSignals];
    badAmount[3] = (BigInt(badAmount[3]) + 1n).toString();
    assert.equal(await snarkjs.groth16.verify(vk, badAmount, proof), false);

    // Tampered escrowTag
    const badEscrow = [...publicSignals];
    badEscrow[6] = "0";
    assert.equal(await snarkjs.groth16.verify(vk, badEscrow, proof), false);
  });

  it("rejects invalid witness inputs (out-of-bounds claimIndex, BN254_FR wraparound, zero totalClaims/amount, invalid modeTag, non-binary pathIndices, bad Merkle sibling)", async () => {
    const secret = 777777777777777777n;
    const recipientHash = sha256_248("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7").value;

    const makeSetup = async ({ amountPerClaim, totalClaims, modeTag, escrowTag = 0n }) => {
      const commitment = await computeCommitment({
        secret,
        amountPerClaim,
        totalClaims,
        modeTag,
        escrowTag,
      });
      const tree = await PoseidonMerkleTree.create(MERKLE_DEPTH);
      const leafIndex = await tree.insert(commitment);
      return { tree, leafIndex };
    };

    // 1. Out-of-bounds claimIndex >= totalClaims (1 >= 1)
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 10_000_000n,
        totalClaims: 1n,
        modeTag: 0n,
      });
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: 1n,
        recipientHash,
        amountPerClaim: 10_000_000n,
        totalClaims: 1n,
        modeTag: 0n,
      });
      await assert.rejects(() => snarkjs.groth16.fullProve(input, WASM_PATH, ZKEY_PATH));
    }

    // 2. BN254_FR - 1n wraparound attack on claimIndex
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 10_000_000n,
        totalClaims: 3n,
        modeTag: 1n,
      });
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: BN254_FR_MODULUS - 1n,
        recipientHash,
        amountPerClaim: 10_000_000n,
        totalClaims: 3n,
        modeTag: 1n,
      });
      await assert.rejects(() => snarkjs.groth16.fullProve(input, WASM_PATH, ZKEY_PATH));
    }

    // 3. totalClaims = 0
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 10_000_000n,
        totalClaims: 0n,
        modeTag: 1n,
      });
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: 0n,
        recipientHash,
        amountPerClaim: 10_000_000n,
        totalClaims: 0n,
        modeTag: 1n,
      });
      await assert.rejects(() => snarkjs.groth16.fullProve(input, WASM_PATH, ZKEY_PATH));
    }

    // 4. amountPerClaim = 0
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 0n,
        totalClaims: 1n,
        modeTag: 0n,
      });
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: 0n,
        recipientHash,
        amountPerClaim: 0n,
        totalClaims: 1n,
        modeTag: 0n,
      });
      await assert.rejects(() => snarkjs.groth16.fullProve(input, WASM_PATH, ZKEY_PATH));
    }

    // 5. Invalid modeTag = 2
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 10_000_000n,
        totalClaims: 2n,
        modeTag: 2n,
      });
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: 0n,
        recipientHash,
        amountPerClaim: 10_000_000n,
        totalClaims: 2n,
        modeTag: 2n,
      });
      await assert.rejects(() => snarkjs.groth16.fullProve(input, WASM_PATH, ZKEY_PATH));
    }

    // 6. Inconsistent modeTag = 0 with totalClaims = 2
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 10_000_000n,
        totalClaims: 2n,
        modeTag: 0n,
      });
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: 0n,
        recipientHash,
        amountPerClaim: 10_000_000n,
        totalClaims: 2n,
        modeTag: 0n,
      });
      await assert.rejects(() => snarkjs.groth16.fullProve(input, WASM_PATH, ZKEY_PATH));
    }

    // 7. Inconsistent modeTag = 1 with totalClaims = 1
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 10_000_000n,
        totalClaims: 1n,
        modeTag: 1n,
      });
      const input = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: 0n,
        recipientHash,
        amountPerClaim: 10_000_000n,
        totalClaims: 1n,
        modeTag: 1n,
      });
      await assert.rejects(() => snarkjs.groth16.fullProve(input, WASM_PATH, ZKEY_PATH));
    }

    // 8. Non-binary pathIndices[0] = 2 and bad Merkle sibling
    {
      const { tree, leafIndex } = await makeSetup({
        amountPerClaim: 10_000_000n,
        totalClaims: 1n,
        modeTag: 0n,
      });
      const valid = await buildCircuitInput({
        tree,
        leafIndex,
        secret,
        claimIndex: 0n,
        recipientHash,
        amountPerClaim: 10_000_000n,
        totalClaims: 1n,
        modeTag: 0n,
      });

      const nonBinary = {
        ...valid,
        pathIndices: ["2", ...valid.pathIndices.slice(1)],
      };
      await assert.rejects(() => snarkjs.groth16.fullProve(nonBinary, WASM_PATH, ZKEY_PATH));

      const badSibling = {
        ...valid,
        pathElements: ["12345", ...valid.pathElements.slice(1)],
      };
      await assert.rejects(() => snarkjs.groth16.fullProve(badSibling, WASM_PATH, ZKEY_PATH));
    }
  });

  it("validates vk_soroban.json and sample_proof_vector.json schema, byte lengths, and BN254 Fr bounds", async () => {
    const vkSoroban = JSON.parse(readFileSync(VK_SOROBAN_PATH, "utf8"));
    const sample = JSON.parse(readFileSync(SAMPLE_VECTOR_PATH, "utf8"));

    const hexRegex = /^[0-9a-f]+$/;
    assert.equal(vkSoroban.protocol, "groth16");
    assert.equal(vkSoroban.curve, "bn254");
    assert.equal(vkSoroban.nPublic, 7);
    assert.equal(vkSoroban.ic.length, 8);

    assert.equal(vkSoroban.alpha.length, 128);
    assert.match(vkSoroban.alpha, hexRegex);
    for (const g2 of [vkSoroban.beta, vkSoroban.gamma, vkSoroban.delta]) {
      assert.equal(g2.length, 256);
      assert.match(g2, hexRegex);
    }
    for (const icPt of vkSoroban.ic) {
      assert.equal(icPt.length, 128);
      assert.match(icPt, hexRegex);
    }

    assert.equal(sample.proof.a.length, 128);
    assert.match(sample.proof.a, hexRegex);
    assert.equal(sample.proof.b.length, 256);
    assert.match(sample.proof.b, hexRegex);
    assert.equal(sample.proof.c.length, 128);
    assert.match(sample.proof.c, hexRegex);

    assert.equal(sample.publicSignals.length, 7);
    assert.equal(sample.publicSignalsHex.length, 7);
    for (let i = 0; i < 7; i++) {
      assert.equal(sample.publicSignalsHex[i].length, 64);
      assert.match(sample.publicSignalsHex[i], hexRegex);
      const val = BigInt("0x" + sample.publicSignalsHex[i]);
      assert.equal(val.toString(), sample.publicSignals[i]);
      assert.ok(val >= 0n && val < BN254_FR_MODULUS);
    }

    // Verify viewingTag matches Poseidon(secret, 999)
    const expectedViewingTag = await computeViewingTag(BigInt(sample.secret.dec));
    assert.equal(sample.viewingTag.dec, expectedViewingTag.toString());
    assert.equal(sample.viewingTag.hex, frToBe32Hex(expectedViewingTag));
  });
});
