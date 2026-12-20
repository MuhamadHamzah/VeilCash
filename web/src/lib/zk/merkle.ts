import { assertFr, poseidonHash } from "./field";

export const MERKLE_DEPTH = 16;
export const MAX_LEAVES = 1 << MERKLE_DEPTH; // 65536
export const ZERO_LEAF = 0n;

export interface MerkleProof {
  root: bigint;
  leaf: bigint;
  leafIndex: number;
  pathElements: bigint[];
  pathIndices: number[];
}

let cachedZeroHashesPromise: Promise<bigint[]> | null = null;

/**
 * Returns memoized zero hashes of length MERKLE_DEPTH + 1 (17):
 * zeros[0] = 0n, zeros[i] = Poseidon(zeros[i-1], zeros[i-1]).
 * zeros[16] is the empty depth-16 Merkle root.
 */
export async function getZeroHashes(): Promise<bigint[]> {
  if (!cachedZeroHashesPromise) {
    cachedZeroHashesPromise = (async () => {
      const zeros: bigint[] = [ZERO_LEAF];
      for (let i = 1; i <= MERKLE_DEPTH; i++) {
        zeros.push(await poseidonHash([zeros[i - 1], zeros[i - 1]]));
      }
      return zeros;
    })();
  }
  return cachedZeroHashesPromise;
}

export class PoseidonMerkleTree {
  private readonly layers: Map<number, bigint>[] = Array.from(
    { length: MERKLE_DEPTH + 1 },
    () => new Map<number, bigint>(),
  );
  private readonly leaves: bigint[] = [];
  private zeroHashes: bigint[] | null = null;

  static async create(initialLeaves: bigint[] = []): Promise<PoseidonMerkleTree> {
    const tree = new PoseidonMerkleTree();
    await tree.init();
    for (const leaf of initialLeaves) {
      await tree.insert(leaf);
    }
    return tree;
  }

  private async ensureZeros(): Promise<bigint[]> {
    if (!this.zeroHashes) {
      this.zeroHashes = await getZeroHashes();
    }
    return this.zeroHashes;
  }

  async init(): Promise<void> {
    await this.ensureZeros();
  }

  getLeafCount(): number {
    return this.leaves.length;
  }

  getLeaves(): bigint[] {
    return [...this.leaves];
  }

  async getRoot(): Promise<bigint> {
    const zeros = await this.ensureZeros();
    return this.layers[MERKLE_DEPTH].get(0) ?? zeros[MERKLE_DEPTH];
  }

  async insert(leaf: bigint): Promise<number> {
    assertFr(leaf, "leaf");
    if (this.leaves.length >= MAX_LEAVES) {
      throw new RangeError(`Merkle tree is full (max ${MAX_LEAVES} leaves).`);
    }

    const zeros = await this.ensureZeros();
    const leafIndex = this.leaves.length;
    this.leaves.push(leaf);

    let currentIndex = leafIndex;
    let currentHash = leaf;
    this.layers[0].set(currentIndex, currentHash);

    for (let level = 0; level < MERKLE_DEPTH; level++) {
      const isRight = (currentIndex & 1) === 1;
      const siblingIndex = isRight ? currentIndex - 1 : currentIndex + 1;
      const siblingHash = this.layers[level].get(siblingIndex) ?? zeros[level];

      const left = isRight ? siblingHash : currentHash;
      const right = isRight ? currentHash : siblingHash;
      currentHash = await poseidonHash([left, right]);

      currentIndex >>= 1;
      this.layers[level + 1].set(currentIndex, currentHash);
    }

    return leafIndex;
  }

  async getProof(leafIndex: number): Promise<MerkleProof> {
    if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= this.leaves.length) {
      throw new RangeError(`Leaf index ${leafIndex} out of bounds [0, ${this.leaves.length - 1}].`);
    }

    const zeros = await this.ensureZeros();
    const pathElements: bigint[] = [];
    const pathIndices: number[] = [];

    let currentIndex = leafIndex;
    for (let level = 0; level < MERKLE_DEPTH; level++) {
      const isRight = (currentIndex & 1) === 1;
      const siblingIndex = isRight ? currentIndex - 1 : currentIndex + 1;
      const siblingHash = this.layers[level].get(siblingIndex) ?? zeros[level];
      pathElements.push(siblingHash);
      pathIndices.push(isRight ? 1 : 0);
      currentIndex >>= 1;
    }

    return {
      root: await this.getRoot(),
      leaf: this.leaves[leafIndex],
      leafIndex,
      pathElements,
      pathIndices,
    };
  }

  static async verifyProof(
    leaf: bigint,
    pathElements: bigint[],
    pathIndices: number[],
    expectedRoot: bigint,
  ): Promise<boolean> {
    if (pathElements.length !== MERKLE_DEPTH || pathIndices.length !== MERKLE_DEPTH) {
      return false;
    }
    assertFr(leaf, "leaf");
    assertFr(expectedRoot, "expectedRoot");

    let current = leaf;
    for (let i = 0; i < MERKLE_DEPTH; i++) {
      const sibling = pathElements[i];
      const idx = pathIndices[i];
      assertFr(sibling, `pathElements[${i}]`);

      if (idx === 0) {
        current = await poseidonHash([current, sibling]);
      } else if (idx === 1) {
        current = await poseidonHash([sibling, current]);
      } else {
        return false;
      }
    }

    return current === expectedRoot;
  }
}
