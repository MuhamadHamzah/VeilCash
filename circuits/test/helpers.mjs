import { createHash } from "node:crypto";
import { buildPoseidon } from "circomlibjs";

export const BN254_FR_MODULUS =
  0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
export const BN254_FQ_MODULUS =
  0x30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47n;
export const MERKLE_DEPTH = 16;

let poseidonInstancePromise = null;

export async function getPoseidon() {
  if (!poseidonInstancePromise) {
    poseidonInstancePromise = buildPoseidon("bn128");
  }
  return poseidonInstancePromise;
}

export async function poseidonHash(inputs) {
  const poseidon = await getPoseidon();
  const bigInputs = inputs.map((v) => {
    const b = BigInt(v);
    if (b < 0n || b >= BN254_FR_MODULUS) {
      throw new RangeError(`Field element out of BN254 Fr range: ${b}`);
    }
    return b;
  });
  const res = poseidon(bigInputs);
  return poseidon.F.toObject(res);
}

export function bigIntToBe32Hex(value) {
  const v = BigInt(value);
  if (v < 0n || v >= 1n << 256n) {
    throw new RangeError(`Value out of 256-bit range: ${v}`);
  }
  return v.toString(16).padStart(64, "0");
}

export function frToBe32Hex(value) {
  const v = BigInt(value);
  if (v < 0n || v >= BN254_FR_MODULUS) {
    throw new RangeError(`Scalar >= BN254_FR_MODULUS: ${v}`);
  }
  return v.toString(16).padStart(64, "0");
}

/**
 * Canonical 31-byte (248-bit) SHA-256 truncation matching Soroban Rust:
 *   digest = sha256(utf8(str))
 *   digest[0] = 0x00
 * Guarantees output < 2^248 < BN254_FR_MODULUS.
 */
export function sha256_248(str) {
  const digest = createHash("sha256").update(str, "utf8").digest();
  const fullHex = Buffer.from(digest).toString("hex");
  const truncated = Uint8Array.from(digest);
  truncated[0] = 0x00;
  const truncatedHex = Buffer.from(truncated).toString("hex");
  return {
    fullHex,
    truncatedHex,
    value: BigInt("0x" + truncatedHex),
  };
}

export function escrowIdToTag(escrowId) {
  if (!escrowId || escrowId === "") {
    return 0n;
  }
  return sha256_248(escrowId).value;
}

export async function computeCommitment({
  secret,
  amountPerClaim,
  totalClaims,
  modeTag,
  escrowTag = 0n,
}) {
  return poseidonHash([
    BigInt(secret),
    BigInt(amountPerClaim),
    BigInt(totalClaims),
    BigInt(modeTag),
    BigInt(escrowTag),
  ]);
}

export async function computeNullifierHash(secret, claimIndex) {
  return poseidonHash([BigInt(secret), BigInt(claimIndex)]);
}

export async function computeViewingTag(secret) {
  return poseidonHash([BigInt(secret), 999n]);
}

export async function computeMerkleZeros(depth = MERKLE_DEPTH) {
  const zeros = [0n];
  for (let i = 0; i < depth; i++) {
    zeros.push(await poseidonHash([zeros[i], zeros[i]]));
  }
  return zeros;
}

export class PoseidonMerkleTree {
  constructor(depth, zeros) {
    this.depth = depth;
    this.zeros = zeros;
    this.leaves = [];
    this.layers = [];
  }

  static async create(depth = MERKLE_DEPTH) {
    const zeros = await computeMerkleZeros(depth);
    const tree = new PoseidonMerkleTree(depth, zeros);
    await tree.rebuild();
    return tree;
  }

  async insert(leaf) {
    const val = BigInt(leaf);
    if (val < 0n || val >= BN254_FR_MODULUS) {
      throw new RangeError(`Leaf out of BN254 Fr range: ${val}`);
    }
    const maxLeaves = 1 << this.depth;
    if (this.leaves.length >= maxLeaves) {
      throw new Error("Merkle tree is full");
    }
    const index = this.leaves.length;
    this.leaves.push(val);
    await this.rebuild();
    return index;
  }

  async rebuild() {
    this.layers = [this.leaves.slice()];
    for (let level = 0; level < this.depth; level++) {
      const prev = this.layers[level];
      const next = [];
      for (let i = 0; i < prev.length; i += 2) {
        const left = prev[i];
        const right = i + 1 < prev.length ? prev[i + 1] : this.zeros[level];
        next.push(await poseidonHash([left, right]));
      }
      this.layers.push(next);
    }
  }

  get root() {
    const top = this.layers[this.depth];
    return top && top.length > 0 ? top[0] : this.zeros[this.depth];
  }

  getProof(leafIndex) {
    if (leafIndex < 0 || leafIndex >= this.leaves.length) {
      throw new RangeError(`Leaf index out of range: ${leafIndex}`);
    }
    const pathElements = [];
    const pathIndices = [];
    let idx = leafIndex;
    for (let level = 0; level < this.depth; level++) {
      const isRight = idx & 1;
      const siblingIdx = isRight ? idx - 1 : idx + 1;
      const layer = this.layers[level];
      const sibling = siblingIdx < layer.length ? layer[siblingIdx] : this.zeros[level];
      pathIndices.push(isRight);
      pathElements.push(sibling);
      idx >>= 1;
    }
    return { pathElements, pathIndices, root: this.root };
  }
}

export function g1PointToSorobanHex(pt) {
  // snarkjs G1 point: [xDec, yDec, "1"]
  const x = BigInt(pt[0]);
  const y = BigInt(pt[1]);
  if (x >= BN254_FQ_MODULUS || y >= BN254_FQ_MODULUS) {
    throw new RangeError("G1 coordinate >= BN254 Fq modulus");
  }
  return bigIntToBe32Hex(x) + bigIntToBe32Hex(y);
}

export function g2PointToSorobanHex(pt) {
  // snarkjs G2 point: [[x_c0, x_c1], [y_c0, y_c1], ["1", "0"]]
  // Soroban Bn254G2Affine: be32(x_c1) || be32(x_c0) || be32(y_c1) || be32(y_c0)
  const x0 = BigInt(pt[0][0]);
  const x1 = BigInt(pt[0][1]);
  const y0 = BigInt(pt[1][0]);
  const y1 = BigInt(pt[1][1]);
  for (const c of [x0, x1, y0, y1]) {
    if (c >= BN254_FQ_MODULUS) {
      throw new RangeError("G2 coordinate >= BN254 Fq modulus");
    }
  }
  return (
    bigIntToBe32Hex(x1) +
    bigIntToBe32Hex(x0) +
    bigIntToBe32Hex(y1) +
    bigIntToBe32Hex(y0)
  );
}

export async function buildCircuitInput({
  tree,
  leafIndex,
  secret,
  claimIndex,
  recipientHash,
  amountPerClaim,
  totalClaims,
  modeTag,
  escrowTag = 0n,
}) {
  const { pathElements, pathIndices, root } = tree.getProof(leafIndex);
  const nullifierHash = await computeNullifierHash(secret, claimIndex);
  return {
    root: root.toString(),
    nullifierHash: nullifierHash.toString(),
    recipientHash: BigInt(recipientHash).toString(),
    amountPerClaim: BigInt(amountPerClaim).toString(),
    totalClaims: BigInt(totalClaims).toString(),
    modeTag: BigInt(modeTag).toString(),
    escrowTag: BigInt(escrowTag).toString(),
    secret: BigInt(secret).toString(),
    claimIndex: BigInt(claimIndex).toString(),
    pathElements: pathElements.map((x) => x.toString()),
    pathIndices: pathIndices.map((x) => x.toString()),
  };
}
