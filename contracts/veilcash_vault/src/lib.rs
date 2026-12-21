#![no_std]

use soroban_poseidon::PoseidonSponge;
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    crypto::bn254::{Bn254, Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    panic_with_error, token::TokenClient, vec, Address, Bytes, BytesN, Env, Symbol, Vec, U256,
};

pub const MERKLE_DEPTH: u32 = 16;
pub const MAX_LEAVES: u32 = 1u32 << MERKLE_DEPTH;
pub const MAX_TOTAL_CLAIMS: u32 = 100;
pub const ROOT_HISTORY_SIZE: u32 = 64;
pub const EXPECTED_IC_LEN: u32 = 8;

const INSTANCE_LIFETIME_THRESHOLD: u32 = 17_280;

/// BN254 scalar field modulus r = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001
pub const BN254_FR_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

/// BN254 base field modulus q = 0x30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47
pub const BN254_FP_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca, 0x8d, 0x3c, 0x20, 0x8c, 0x16, 0xd8, 0x7c, 0xfd, 0x47,
];

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    InvalidVerificationKey = 1,
    ScalarOutOfRange = 2,
    InvalidAmount = 3,
    InvalidMode = 4,
    InvalidTotalClaims = 5,
    MerkleTreeFull = 6,
    CommitmentAlreadyExists = 7,
    UnknownRoot = 8,
    NullifierAlreadyUsed = 9,
    InvalidProof = 10,
    InsufficientVaultBalance = 11,
}

#[derive(Clone)]
#[contracttype]
pub struct Groth16VerificationKey {
    pub alpha: Bn254G1Affine,
    pub beta: Bn254G2Affine,
    pub gamma: Bn254G2Affine,
    pub delta: Bn254G2Affine,
    pub ic: Vec<Bn254G1Affine>,
}

#[derive(Clone)]
#[contracttype]
pub struct Groth16Proof {
    pub a: Bn254G1Affine,
    pub b: Bn254G2Affine,
    pub c: Bn254G1Affine,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct NoteMetadata {
    pub amount_per_claim: i128,
    pub total_claims: u32,
    pub mode: u32,
    pub escrow_tag: BytesN<32>,
    pub leaf_index: u32,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contractclient(name = "PriceFeedClient")]
pub trait PriceFeedTrait {
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

#[contracttype]
pub enum DataKey {
    Admin,
    Token,
    Vk,
    LeafCount,
    FilledSubtrees,
    Zeros,
    RootsRing,
    RootIdx,
    TotalDeposited,
    TotalClaimed,
    Leaf(u32),
    Nullifier(BytesN<32>),
    NoteMeta(BytesN<32>),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositEvent {
    #[topic]
    pub commitment: BytesN<32>,
    pub leaf_index: u32,
    pub total_amount: i128,
    pub total_claims: u32,
    pub mode: u32,
    pub escrow_tag: BytesN<32>,
    pub new_root: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClaimEvent {
    #[topic]
    pub nullifier_hash: BytesN<32>,
    pub recipient: Address,
    pub amount_per_claim: i128,
    pub mode: u32,
    pub escrow_tag: BytesN<32>,
}

fn bump_instance(env: &Env) {
    let max_ttl = env.storage().max_ttl();
    let threshold = INSTANCE_LIFETIME_THRESHOLD.min(max_ttl);
    env.storage().instance().extend_ttl(threshold, max_ttl);
}

fn set_persistent<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(
    env: &Env,
    key: &DataKey,
    val: &V,
) {
    env.storage().persistent().set(key, val);
    let max_ttl = env.storage().max_ttl();
    env.storage().persistent().extend_ttl(key, max_ttl, max_ttl);
}

/// Rejects any 32-byte big-endian scalar >= BN254_FR_MODULUS before Bn254Fr conversion,
/// preventing silent modulo reduction / field aliasing.
fn assert_canonical_fr(_env: &Env, bytes: &BytesN<32>) -> Result<Bn254Fr, VaultError> {
    if bytes.to_array() >= BN254_FR_MODULUS_BE {
        return Err(VaultError::ScalarOutOfRange);
    }
    Ok(Bn254Fr::from_bytes(bytes.clone()))
}

fn bytes32_to_u256(env: &Env, bytes: &BytesN<32>) -> U256 {
    U256::from_be_bytes(env, &Bytes::from_array(env, &bytes.to_array()))
}

fn u256_to_bytes32(env: &Env, val: &U256) -> BytesN<32> {
    let be = val.to_be_bytes();
    let mut arr = [0u8; 32];
    be.copy_into_slice(&mut arr);
    BytesN::from_array(env, &arr)
}

fn poseidon2(
    env: &Env,
    sponge: &mut PoseidonSponge<3, Bn254Fr>,
    left: &BytesN<32>,
    right: &BytesN<32>,
) -> BytesN<32> {
    let inputs = vec![env, bytes32_to_u256(env, left), bytes32_to_u256(env, right)];
    let hash = sponge.compute_hash(&inputs);
    u256_to_bytes32(env, &hash)
}

fn validate_g1_point(bn254: &Bn254, pt: &Bn254G1Affine) -> Result<(), VaultError> {
    let arr = pt.to_array();
    if arr == [0u8; 64] {
        return Err(VaultError::InvalidProof);
    }
    if arr[..32] >= BN254_FP_MODULUS_BE[..] || arr[32..64] >= BN254_FP_MODULUS_BE[..] {
        return Err(VaultError::InvalidProof);
    }
    if !bn254.g1_is_on_curve(pt) {
        return Err(VaultError::InvalidProof);
    }
    Ok(())
}

fn validate_g2_point(pt: &Bn254G2Affine) -> Result<(), VaultError> {
    let arr = pt.to_array();
    if arr == [0u8; 128] {
        return Err(VaultError::InvalidProof);
    }
    for chunk in arr.chunks_exact(32) {
        if chunk >= &BN254_FP_MODULUS_BE[..] {
            return Err(VaultError::InvalidProof);
        }
    }
    Ok(())
}

fn validate_mode_and_claims(mode: u32, total_claims: u32) -> Result<(), VaultError> {
    match mode {
        0 => {
            if total_claims != 1 {
                return Err(VaultError::InvalidTotalClaims);
            }
            Ok(())
        }
        1 => {
            if !(2..=MAX_TOTAL_CLAIMS).contains(&total_claims) {
                return Err(VaultError::InvalidTotalClaims);
            }
            Ok(())
        }
        _ => Err(VaultError::InvalidMode),
    }
}

fn is_known_root_internal(env: &Env, root: &BytesN<32>) -> bool {
    if root.to_array() == [0u8; 32] {
        return false;
    }
    let roots: Vec<BytesN<32>> = env
        .storage()
        .instance()
        .get(&DataKey::RootsRing)
        .unwrap_or_else(|| Vec::new(env));
    for i in 0..roots.len() {
        if roots.get_unchecked(i) == *root {
            return true;
        }
    }
    false
}

fn is_nullifier_used_internal(env: &Env, nullifier_hash: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .get(&DataKey::Nullifier(nullifier_hash.clone()))
        .unwrap_or(false)
}

pub fn sha256_248_bytes(env: &Env, addr: &Address) -> BytesN<32> {
    let mut digest = env.crypto().sha256(&addr.to_string().to_bytes()).to_array();
    digest[0] = 0x00;
    BytesN::from_array(env, &digest)
}

#[contract]
pub struct VeilCashVault;

#[contractimpl]
impl VeilCashVault {
    pub fn __constructor(
        env: Env,
        admin: Address,
        token: Address,
        vk: Groth16VerificationKey,
    ) {
        if vk.ic.len() != EXPECTED_IC_LEN {
            panic_with_error!(&env, VaultError::InvalidVerificationKey);
        }

        let bn254 = env.crypto().bn254();
        if validate_g1_point(&bn254, &vk.alpha).is_err()
            || validate_g2_point(&vk.beta).is_err()
            || validate_g2_point(&vk.gamma).is_err()
            || validate_g2_point(&vk.delta).is_err()
        {
            panic_with_error!(&env, VaultError::InvalidVerificationKey);
        }
        for i in 0..vk.ic.len() {
            if validate_g1_point(&bn254, &vk.ic.get_unchecked(i)).is_err() {
                panic_with_error!(&env, VaultError::InvalidVerificationKey);
            }
        }

        let mut sponge = PoseidonSponge::<3, Bn254Fr>::new(&env);
        let mut zeros = Vec::new(&env);
        let mut filled_subtrees = Vec::new(&env);
        let mut current_zero = BytesN::from_array(&env, &[0u8; 32]);

        for _ in 0..MERKLE_DEPTH {
            zeros.push_back(current_zero.clone());
            filled_subtrees.push_back(current_zero.clone());
            current_zero = poseidon2(&env, &mut sponge, &current_zero, &current_zero);
        }
        let empty_root = current_zero;

        let roots_ring = vec![&env, empty_root];

        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Vk, &vk);
        env.storage().instance().set(&DataKey::LeafCount, &0u32);
        env.storage().instance().set(&DataKey::Zeros, &zeros);
        env.storage()
            .instance()
            .set(&DataKey::FilledSubtrees, &filled_subtrees);
        env.storage()
            .instance()
            .set(&DataKey::RootsRing, &roots_ring);
        env.storage().instance().set(&DataKey::RootIdx, &0u32);
        env.storage()
            .instance()
            .set(&DataKey::TotalDeposited, &0i128);
        env.storage().instance().set(&DataKey::TotalClaimed, &0i128);
        let max_ttl = env.storage().max_ttl();
        env.storage().instance().extend_ttl(max_ttl, max_ttl);
    }

    pub fn deposit(
        env: Env,
        from: Address,
        commitment: BytesN<32>,
        total_amount: i128,
        total_claims: u32,
        mode: u32,
        escrow_tag: BytesN<32>,
    ) -> Result<u32, VaultError> {
        from.require_auth();
        bump_instance(&env);

        if total_amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        validate_mode_and_claims(mode, total_claims)?;
        if total_amount % (total_claims as i128) != 0 {
            return Err(VaultError::InvalidAmount);
        }
        let amount_per_claim = total_amount / (total_claims as i128);
        if amount_per_claim > (u64::MAX as i128) {
            return Err(VaultError::InvalidAmount);
        }

        assert_canonical_fr(&env, &commitment)?;
        assert_canonical_fr(&env, &escrow_tag)?;

        let leaf_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::LeafCount)
            .unwrap_or(0);
        if leaf_count >= MAX_LEAVES {
            return Err(VaultError::MerkleTreeFull);
        }

        let note_key = DataKey::NoteMeta(commitment.clone());
        if env.storage().persistent().has(&note_key) {
            return Err(VaultError::CommitmentAlreadyExists);
        }

        let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let token_client = TokenClient::new(&env, &token);
        token_client.transfer(&from, env.current_contract_address(), &total_amount);

        let zeros: Vec<BytesN<32>> = env.storage().instance().get(&DataKey::Zeros).unwrap();
        let mut filled_subtrees: Vec<BytesN<32>> = env
            .storage()
            .instance()
            .get(&DataKey::FilledSubtrees)
            .unwrap();

        let mut sponge = PoseidonSponge::<3, Bn254Fr>::new(&env);
        let mut current_index = leaf_count;
        let mut current_hash = commitment.clone();

        for level in 0..MERKLE_DEPTH {
            if current_index.is_multiple_of(2) {
                let right = zeros.get_unchecked(level);
                filled_subtrees.set(level, current_hash.clone());
                current_hash = poseidon2(&env, &mut sponge, &current_hash, &right);
            } else {
                let left = filled_subtrees.get_unchecked(level);
                current_hash = poseidon2(&env, &mut sponge, &left, &current_hash);
            }
            current_index /= 2;
        }
        let new_root = current_hash;

        let mut roots_ring: Vec<BytesN<32>> =
            env.storage().instance().get(&DataKey::RootsRing).unwrap();
        let root_idx: u32 = env.storage().instance().get(&DataKey::RootIdx).unwrap();
        let next_idx = (root_idx + 1) % ROOT_HISTORY_SIZE;
        if roots_ring.len() < ROOT_HISTORY_SIZE {
            roots_ring.push_back(new_root.clone());
        } else {
            roots_ring.set(next_idx, new_root.clone());
        }

        env.storage()
            .instance()
            .set(&DataKey::FilledSubtrees, &filled_subtrees);
        env.storage()
            .instance()
            .set(&DataKey::RootsRing, &roots_ring);
        env.storage().instance().set(&DataKey::RootIdx, &next_idx);
        env.storage()
            .instance()
            .set(&DataKey::LeafCount, &(leaf_count + 1));

        let total_deposited: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalDeposited)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&DataKey::TotalDeposited, &(total_deposited + total_amount));

        set_persistent(&env, &DataKey::Leaf(leaf_count), &commitment);
        set_persistent(
            &env,
            &note_key,
            &NoteMetadata {
                amount_per_claim,
                total_claims,
                mode,
                escrow_tag: escrow_tag.clone(),
                leaf_index: leaf_count,
            },
        );

        DepositEvent {
            commitment,
            leaf_index: leaf_count,
            total_amount,
            total_claims,
            mode,
            escrow_tag,
            new_root,
        }
        .publish(&env);

        Ok(leaf_count)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn claim(
        env: Env,
        proof: Groth16Proof,
        root: BytesN<32>,
        nullifier_hash: BytesN<32>,
        recipient: Address,
        amount_per_claim: i128,
        total_claims: u32,
        mode: u32,
        escrow_tag: BytesN<32>,
    ) -> Result<(), VaultError> {
        // NOTE: NO recipient.require_auth()! Relayed/sponsored submissions are allowed
        // because recipient is cryptographically bound via public input [2] (sha256_248).
        bump_instance(&env);

        if amount_per_claim <= 0 || amount_per_claim > (u64::MAX as i128) {
            return Err(VaultError::InvalidAmount);
        }
        validate_mode_and_claims(mode, total_claims)?;

        let root_fr = assert_canonical_fr(&env, &root)?;
        let nullifier_fr = assert_canonical_fr(&env, &nullifier_hash)?;
        let escrow_fr = assert_canonical_fr(&env, &escrow_tag)?;

        if !is_known_root_internal(&env, &root) {
            return Err(VaultError::UnknownRoot);
        }
        if is_nullifier_used_internal(&env, &nullifier_hash) {
            return Err(VaultError::NullifierAlreadyUsed);
        }

        let bn254 = env.crypto().bn254();
        validate_g1_point(&bn254, &proof.a)?;
        validate_g2_point(&proof.b)?;
        validate_g1_point(&bn254, &proof.c)?;

        let recipient_hash = sha256_248_bytes(&env, &recipient);
        let recipient_fr = Bn254Fr::from_bytes(recipient_hash);
        let amount_fr = Bn254Fr::from_u256(U256::from_u128(&env, amount_per_claim as u128));
        let total_claims_fr = Bn254Fr::from_u256(U256::from_u32(&env, total_claims));
        let mode_fr = Bn254Fr::from_u256(U256::from_u32(&env, mode));

        let vk: Groth16VerificationKey = env.storage().instance().get(&DataKey::Vk).unwrap();
        if vk.ic.len() != EXPECTED_IC_LEN {
            return Err(VaultError::InvalidVerificationKey);
        }

        let public_inputs = vec![
            &env,
            root_fr,
            nullifier_fr,
            recipient_fr,
            amount_fr,
            total_claims_fr,
            mode_fr,
            escrow_fr,
        ];

        let mut ic_points = Vec::new(&env);
        for i in 1..EXPECTED_IC_LEN {
            ic_points.push_back(vk.ic.get_unchecked(i));
        }

        let msm = bn254.g1_msm(ic_points, public_inputs);
        let vk_x = bn254.g1_add(&vk.ic.get_unchecked(0), &msm);
        let neg_a = -proof.a.clone();

        let vp1 = vec![&env, neg_a, vk.alpha, vk_x, proof.c];
        let vp2 = vec![&env, proof.b, vk.beta, vk.gamma, vk.delta];
        if !bn254.pairing_check(vp1, vp2) {
            return Err(VaultError::InvalidProof);
        }

        let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let token_client = TokenClient::new(&env, &token);
        let contract_addr = env.current_contract_address();
        if token_client.balance(&contract_addr) < amount_per_claim {
            return Err(VaultError::InsufficientVaultBalance);
        }

        // CEI: mark nullifier used BEFORE external token transfer
        set_persistent(&env, &DataKey::Nullifier(nullifier_hash.clone()), &true);

        let total_claimed: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalClaimed)
            .unwrap_or(0);
        env.storage()
            .instance()
            .set(&DataKey::TotalClaimed, &(total_claimed + amount_per_claim));

        token_client.transfer(&contract_addr, &recipient, &amount_per_claim);

        // ClaimEvent NEVER references sender, commitment, or leaf_index
        ClaimEvent {
            nullifier_hash,
            recipient,
            amount_per_claim,
            mode,
            escrow_tag,
        }
        .publish(&env);

        Ok(())
    }

    pub fn get_merkle_root(env: Env) -> BytesN<32> {
        let roots: Vec<BytesN<32>> = env.storage().instance().get(&DataKey::RootsRing).unwrap();
        let idx: u32 = env.storage().instance().get(&DataKey::RootIdx).unwrap();
        roots.get_unchecked(idx)
    }

    pub fn get_leaf_count(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::LeafCount)
            .unwrap_or(0)
    }

    pub fn get_leaves(env: Env, start: u32, limit: u32) -> Vec<BytesN<32>> {
        let leaf_count = Self::get_leaf_count(env.clone());
        let mut out = Vec::new(&env);
        if start >= leaf_count || limit == 0 {
            return out;
        }
        let end = start.saturating_add(limit).min(leaf_count);
        for i in start..end {
            let leaf: BytesN<32> = env
                .storage()
                .persistent()
                .get(&DataKey::Leaf(i))
                .expect("missing leaf for index < leaf_count");
            out.push_back(leaf);
        }
        out
    }

    pub fn is_nullifier_used(env: Env, nullifier_hash: BytesN<32>) -> bool {
        is_nullifier_used_internal(&env, &nullifier_hash)
    }

    pub fn is_known_root(env: Env, root: BytesN<32>) -> bool {
        is_known_root_internal(&env, &root)
    }

    pub fn get_token(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    pub fn get_note_metadata(env: Env, commitment: BytesN<32>) -> Option<NoteMetadata> {
        env.storage().persistent().get(&DataKey::NoteMeta(commitment))
    }

    pub fn get_oracle_price(env: Env, oracle: Address, symbol: Symbol) -> Option<i128> {
        let client = PriceFeedClient::new(&env, &oracle);
        match client.try_lastprice(&Asset::Other(symbol)) {
            Ok(Ok(Some(data))) => Some(data.price),
            _ => None,
        }
    }
}
