pragma circom 2.1.6;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

// Switches two inputs based on selector s in {0, 1}.
// Enforces binary s to prevent non-boolean selector attacks.
template DualMux() {
    signal input in[2];
    signal input s;
    signal output out[2];

    s * (1 - s) === 0;
    out[0] <== (in[1] - in[0]) * s + in[0];
    out[1] <== (in[0] - in[1]) * s + in[1];
}

// Verifies depth-`levels` Poseidon Merkle inclusion of `leaf` against `root`.
template MerkleTreeChecker(levels) {
    signal input leaf;
    signal input root;
    signal input pathElements[levels];
    signal input pathIndices[levels];

    component mux[levels];
    component hashers[levels];

    signal hashes[levels + 1];
    hashes[0] <== leaf;

    for (var i = 0; i < levels; i++) {
        mux[i] = DualMux();
        mux[i].in[0] <== hashes[i];
        mux[i].in[1] <== pathElements[i];
        mux[i].s <== pathIndices[i];

        hashers[i] = Poseidon(2);
        hashers[i].inputs[0] <== mux[i].out[0];
        hashers[i].inputs[1] <== mux[i].out[1];

        hashes[i + 1] <== hashers[i].out;
    }

    root === hashes[levels];
}

// VeilCash Note Claim Circuit (BN254 Groth16)
// Supports 1-on-1 private vouchers (modeTag=0, totalClaims=1)
// and multi-claim drops (modeTag=1, totalClaims>=2, 0 <= claimIndex < totalClaims).
template VeilCashNote(levels) {
    // Public inputs MUST be declared first in exact 0..6 index order:
    signal input root;
    signal input nullifierHash;
    signal input recipientHash;
    signal input amountPerClaim;
    signal input totalClaims;
    signal input modeTag;
    signal input escrowTag;

    // Private inputs:
    signal input secret;
    signal input claimIndex;
    signal input pathElements[levels];
    signal input pathIndices[levels];

    // 1. Range-check claimIndex and totalClaims to 16 bits before LessThan(16)
    //    to prevent BN254 scalar field modular wraparound attacks.
    component claimIndexBits = Num2Bits(16);
    claimIndexBits.in <== claimIndex;

    component totalClaimsBits = Num2Bits(16);
    totalClaimsBits.in <== totalClaims;

    // 2. Enforce totalClaims >= 1 and 0 <= claimIndex < totalClaims
    component totalClaimsIsZero = IsZero();
    totalClaimsIsZero.in <== totalClaims;
    totalClaimsIsZero.out === 0;

    component claimInRange = LessThan(16);
    claimInRange.in[0] <== claimIndex;
    claimInRange.in[1] <== totalClaims;
    claimInRange.out === 1;

    // 3. Enforce amountPerClaim is a positive 64-bit integer (> 0, < 2^64)
    component amountBits = Num2Bits(64);
    amountBits.in <== amountPerClaim;

    component amountIsZero = IsZero();
    amountIsZero.in <== amountPerClaim;
    amountIsZero.out === 0;

    // 4. Enforce modeTag in {0, 1}:
    //    - modeTag == 0 (1-on-1 voucher) => totalClaims == 1
    //    - modeTag == 1 (multi-claim drop) => totalClaims >= 2
    modeTag * (modeTag - 1) === 0;
    (1 - modeTag) * (totalClaims - 1) === 0;

    component totalClaimsIsOne = IsEqual();
    totalClaimsIsOne.in[0] <== totalClaims;
    totalClaimsIsOne.in[1] <== 1;
    totalClaimsIsOne.out * modeTag === 0;

    // 5. Compute note commitment = Poseidon(5)([secret, amountPerClaim, totalClaims, modeTag, escrowTag])
    component commitmentHasher = Poseidon(5);
    commitmentHasher.inputs[0] <== secret;
    commitmentHasher.inputs[1] <== amountPerClaim;
    commitmentHasher.inputs[2] <== totalClaims;
    commitmentHasher.inputs[3] <== modeTag;
    commitmentHasher.inputs[4] <== escrowTag;

    // 6. Enforce deterministic per-slot nullifierHash = Poseidon(2)([secret, claimIndex])
    component nullifierHasher = Poseidon(2);
    nullifierHasher.inputs[0] <== secret;
    nullifierHasher.inputs[1] <== claimIndex;
    nullifierHash === nullifierHasher.out;

    // 7. Verify depth-`levels` Poseidon Merkle inclusion of commitment under `root`
    component merkleChecker = MerkleTreeChecker(levels);
    merkleChecker.leaf <== commitmentHasher.out;
    merkleChecker.root <== root;
    for (var i = 0; i < levels; i++) {
        merkleChecker.pathElements[i] <== pathElements[i];
        merkleChecker.pathIndices[i] <== pathIndices[i];
    }

    // 8. Quadratic binding constraint on recipientHash so optimizer preserves it in R1CS
    signal recipientHashSq;
    recipientHashSq <== recipientHash * recipientHash;
}

component main {
    public [
        root,
        nullifierHash,
        recipientHash,
        amountPerClaim,
        totalClaims,
        modeTag,
        escrowTag
    ]
} = VeilCashNote(16);
