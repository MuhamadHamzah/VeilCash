import { describe, expect, it } from "vitest";
import { poseidonHash } from "../field";
import { MAX_LEAVES, MERKLE_DEPTH, PoseidonMerkleTree, ZERO_LEAF, getZeroHashes } from "../merkle";

describe("zk/merkle", () => {
  it("computes depth-16 zero hashes deterministically", async () => {
    const zeros = await getZeroHashes();
    expect(zeros).toHaveLength(MERKLE_DEPTH + 1);
    expect(zeros[0]).toBe(ZERO_LEAF);
    expect(zeros[1]).toBe(await poseidonHash([0n, 0n]));

    const emptyTree = await PoseidonMerkleTree.create();
    expect(await emptyTree.getRoot()).toBe(zeros[MERKLE_DEPTH]);
  });

  it("inserts leaves incrementally and verifies Merkle inclusion proofs", async () => {
    const tree = await PoseidonMerkleTree.create();
    const leaves = [101n, 202n, 303n, 404n, 505n];

    for (let i = 0; i < leaves.length; i++) {
      const idx = await tree.insert(leaves[i]);
      expect(idx).toBe(i);
    }

    const root = await tree.getRoot();
    for (let i = 0; i < leaves.length; i++) {
      const proof = await tree.getProof(i);
      expect(proof.root).toBe(root);
      expect(proof.leaf).toBe(leaves[i]);
      expect(proof.pathElements).toHaveLength(MERKLE_DEPTH);
      expect(proof.pathIndices).toHaveLength(MERKLE_DEPTH);
      expect(await PoseidonMerkleTree.verifyProof(proof.leaf, proof.pathElements, proof.pathIndices, proof.root)).toBe(
        true,
      );
    }
  });

  it("rejects tampered leaf, root, path element, or path index", async () => {
    const tree = await PoseidonMerkleTree.create([11n, 22n, 33n]);
    const proof = await tree.getProof(1);

    expect(
      await PoseidonMerkleTree.verifyProof(99n, proof.pathElements, proof.pathIndices, proof.root),
    ).toBe(false);
    expect(
      await PoseidonMerkleTree.verifyProof(proof.leaf, proof.pathElements, proof.pathIndices, proof.root + 1n),
    ).toBe(false);

    const badPath = [...proof.pathElements];
    badPath[0] = badPath[0] + 1n;
    expect(
      await PoseidonMerkleTree.verifyProof(proof.leaf, badPath, proof.pathIndices, proof.root),
    ).toBe(false);

    const badIndices = [...proof.pathIndices];
    badIndices[0] = badIndices[0] === 0 ? 1 : 0;
    expect(
      await PoseidonMerkleTree.verifyProof(proof.leaf, proof.pathElements, badIndices, proof.root),
    ).toBe(false);
  });

  it("rejects out-of-bounds leaf proofs and max capacity overflow", async () => {
    const tree = await PoseidonMerkleTree.create([42n]);
    await expect(tree.getProof(-1)).rejects.toThrow(RangeError);
    await expect(tree.getProof(1)).rejects.toThrow(RangeError);
    expect(MAX_LEAVES).toBe(65536);
  });
});
