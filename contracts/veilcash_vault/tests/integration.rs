use serde::Deserialize;
use soroban_poseidon::PoseidonSponge;
use soroban_sdk::{
    contract, contractimpl,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    testutils::{storage::Persistent as _, Address as _, Events},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, Symbol, Vec, U256,
};
use veilcash_vault::{
    sha256_248_bytes, Asset, DataKey, Groth16Proof, Groth16VerificationKey, PriceData, VaultError,
    VeilCashVault, VeilCashVaultClient, BN254_FR_MODULUS_BE,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct VkJson {
    alpha: String,
    beta: String,
    gamma: String,
    delta: String,
    ic: std::vec::Vec<String>,
}

#[derive(Deserialize)]
struct ProofJson {
    a: String,
    b: String,
    c: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SampleVectorJson {
    proof: ProofJson,
    public_signals_hex: std::vec::Vec<String>,
    recipient_address: String,
    #[serde(rename = "sha256_248")]
    sha256_248: Sha256VectorJson,
    commitment: HexDecJson,
    merkle: MerkleVectorJson,
    poseidon_vectors: PoseidonVectorsJson,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Sha256VectorJson {
    truncated_hex: String,
}

#[derive(Deserialize)]
struct HexDecJson {
    hex: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MerkleVectorJson {
    empty_root: HexDecJson,
    root_after_insert: HexDecJson,
}

#[derive(Deserialize)]
struct PoseidonVectorsJson {
    t3_1_2: String,
    t3_3_4: String,
    t6_1_2_3_4_5: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MultiClaimVectorJson {
    commitment_hex: String,
    root_hex: String,
    total_amount: String,
    amount_per_claim: String,
    total_claims: u32,
    mode_tag: u32,
    escrow_tag_hex: String,
    slots: std::vec::Vec<SlotVectorJson>,
    second_leaf: SecondLeafJson,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SlotVectorJson {
    recipient_address: String,
    nullifier_hash_hex: String,
    proof: ProofJson,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecondLeafJson {
    leaf_index: u32,
    commitment_hex: String,
    root_hex: String,
    recipient_address: String,
    nullifier_hash_hex: String,
    amount_per_claim: String,
    total_claims: u32,
    mode_tag: u32,
    escrow_tag_hex: String,
    proof: ProofJson,
}

fn hex_to_bytes32(env: &Env, hex_str: &str) -> BytesN<32> {
    let raw = hex::decode(hex_str).expect("valid 32-byte hex");
    let arr: [u8; 32] = raw.try_into().expect("32 bytes");
    BytesN::from_array(env, &arr)
}

fn hex_to_g1(env: &Env, hex_str: &str) -> Bn254G1Affine {
    let raw = hex::decode(hex_str).expect("valid 64-byte hex");
    let arr: [u8; 64] = raw.try_into().expect("64 bytes");
    Bn254G1Affine::from_bytes(BytesN::from_array(env, &arr))
}

fn hex_to_g2(env: &Env, hex_str: &str) -> Bn254G2Affine {
    let raw = hex::decode(hex_str).expect("valid 128-byte hex");
    let arr: [u8; 128] = raw.try_into().expect("128 bytes");
    Bn254G2Affine::from_bytes(BytesN::from_array(env, &arr))
}

fn load_vk(env: &Env) -> Groth16VerificationKey {
    let raw = include_str!("../../../circuits/build/vk_soroban.json");
    let parsed: VkJson = serde_json::from_str(raw).expect("parse vk_soroban.json");
    let mut ic = Vec::new(env);
    for item in parsed.ic {
        ic.push_back(hex_to_g1(env, &item));
    }
    Groth16VerificationKey {
        alpha: hex_to_g1(env, &parsed.alpha),
        beta: hex_to_g2(env, &parsed.beta),
        gamma: hex_to_g2(env, &parsed.gamma),
        delta: hex_to_g2(env, &parsed.delta),
        ic,
    }
}

fn load_proof(env: &Env, p: &ProofJson) -> Groth16Proof {
    Groth16Proof {
        a: hex_to_g1(env, &p.a),
        b: hex_to_g2(env, &p.b),
        c: hex_to_g1(env, &p.c),
    }
}

fn load_sample_vector() -> SampleVectorJson {
    let raw = include_str!("../../../circuits/build/sample_proof_vector.json");
    serde_json::from_str(raw).expect("parse sample_proof_vector.json")
}

fn load_multi_vector() -> MultiClaimVectorJson {
    let raw = include_str!("fixtures/multi_claim_3_vector.json");
    serde_json::from_str(raw).expect("parse multi_claim_3_vector.json")
}

fn setup_vault<'a>() -> (
    Env,
    VeilCashVaultClient<'a>,
    Address,
    Address,
    TokenClient<'a>,
    soroban_sdk::xdr::Asset,
) {
    let env = Env::default();
    env.mock_all_auths();

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();
    let token_client = TokenClient::new(&env, &token_id);
    let token_admin_client = StellarAssetClient::new(&env, &token_id);

    let admin = Address::generate(&env);
    let vk = load_vk(&env);
    let vault_id = env.register(VeilCashVault, (&admin, &token_id, &vk));
    let client = VeilCashVaultClient::new(&env, &vault_id);

    let sender = Address::generate(&env);
    token_admin_client.mint(&sender, &1_000_000_000); // 100 USDC

    (env, client, sender, token_id, token_client, sac.asset())
}

#[contract]
pub struct MockReflectorOracle;

#[contractimpl]
impl MockReflectorOracle {
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        match asset {
            Asset::Other(sym) if sym == Symbol::new(&env, "EUR") => Some(PriceData {
                price: 108_500_000_000_000,
                timestamp: 1_700_000_000,
            }),
            _ => None,
        }
    }
}

#[test]
fn test_poseidon_and_sha256_248_match_circuit_vectors() {
    let (env, client, _, _, _, _) = setup_vault();
    let sample = load_sample_vector();

    // 1. Empty Merkle root matches sample_proof_vector.json
    let expected_empty_root = hex_to_bytes32(&env, &sample.merkle.empty_root.hex);
    assert_eq!(client.get_merkle_root(), expected_empty_root);
    assert!(client.is_known_root(&expected_empty_root));

    // 2. sha256_248 matches JS sha256_248 byte-for-byte
    let addr = Address::from_str(&env, &sample.recipient_address);
    let computed_sha = sha256_248_bytes(&env, &addr);
    assert_eq!(
        computed_sha,
        hex_to_bytes32(&env, &sample.sha256_248.truncated_hex)
    );

    // 3. Poseidon T=3 and T=6 vectors match circomlibjs
    let mut sponge3 = PoseidonSponge::<3, Bn254Fr>::new(&env);
    let h12 = sponge3.compute_hash(&vec![
        &env,
        U256::from_u32(&env, 1),
        U256::from_u32(&env, 2),
    ]);
    let mut arr12 = [0u8; 32];
    h12.to_be_bytes().copy_into_slice(&mut arr12);
    assert_eq!(
        BytesN::from_array(&env, &arr12),
        hex_to_bytes32(&env, &sample.poseidon_vectors.t3_1_2)
    );

    let h34 = sponge3.compute_hash(&vec![
        &env,
        U256::from_u32(&env, 3),
        U256::from_u32(&env, 4),
    ]);
    let mut arr34 = [0u8; 32];
    h34.to_be_bytes().copy_into_slice(&mut arr34);
    assert_eq!(
        BytesN::from_array(&env, &arr34),
        hex_to_bytes32(&env, &sample.poseidon_vectors.t3_3_4)
    );

    let mut sponge6 = PoseidonSponge::<6, Bn254Fr>::new(&env);
    let h12345 = sponge6.compute_hash(&vec![
        &env,
        U256::from_u32(&env, 1),
        U256::from_u32(&env, 2),
        U256::from_u32(&env, 3),
        U256::from_u32(&env, 4),
        U256::from_u32(&env, 5),
    ]);
    let mut arr12345 = [0u8; 32];
    h12345.to_be_bytes().copy_into_slice(&mut arr12345);
    assert_eq!(
        BytesN::from_array(&env, &arr12345),
        hex_to_bytes32(&env, &sample.poseidon_vectors.t6_1_2_3_4_5)
    );
}

fn ensure_trustline(env: &Env, address: &Address, asset: &soroban_sdk::xdr::Asset) {
    use soroban_sdk::xdr;
    let account_id = match xdr::ScAddress::from(address) {
        xdr::ScAddress::Account(id) => id,
        other => panic!("expected account address, got {other:?}"),
    };
    let add_entry = |key: xdr::LedgerKey, data: xdr::LedgerEntryData| {
        let entry = xdr::LedgerEntry {
            data,
            last_modified_ledger_seq: 0,
            ext: xdr::LedgerEntryExt::V0,
        };
        let _ = env
            .host()
            .add_ledger_entry(&std::rc::Rc::new(key), &std::rc::Rc::new(entry), None);
    };
    add_entry(
        xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
            account_id: account_id.clone(),
        }),
        xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: account_id.clone(),
            balance: 0,
            flags: 0,
            home_domain: Default::default(),
            inflation_dest: None,
            num_sub_entries: 0,
            seq_num: xdr::SequenceNumber(0),
            thresholds: xdr::Thresholds([1; 4]),
            signers: xdr::VecM::default(),
            ext: xdr::AccountEntryExt::V0,
        }),
    );
    let tl_asset = match asset.clone() {
        xdr::Asset::Native => xdr::TrustLineAsset::Native,
        xdr::Asset::CreditAlphanum4(a) => xdr::TrustLineAsset::CreditAlphanum4(a),
        xdr::Asset::CreditAlphanum12(a) => xdr::TrustLineAsset::CreditAlphanum12(a),
    };
    add_entry(
        xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine {
            account_id: account_id.clone(),
            asset: tl_asset.clone(),
        }),
        xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
            account_id,
            asset: tl_asset,
            balance: 0,
            limit: i64::MAX,
            flags: xdr::TrustLineFlags::AuthorizedFlag as u32,
            ext: xdr::TrustLineEntryExt::V0,
        }),
    );
}

#[test]
fn test_single_voucher_deposit_zk_claim_and_nullifier_rejection() {
    let (env, client, sender, token_id, token_client, sac_asset) = setup_vault();
    let sample = load_sample_vector();

    assert_eq!(client.get_token(), token_id);
    assert_eq!(client.get_leaf_count(), 0);

    let commitment = hex_to_bytes32(&env, &sample.commitment.hex);
    let zero_tag = BytesN::from_array(&env, &[0u8; 32]);
    let amount = 10_000_000i128;

    let leaf_index = client.deposit(&sender, &commitment, &amount, &1u32, &0u32, &zero_tag);
    assert_eq!(leaf_index, 0);
    assert_eq!(client.get_leaf_count(), 1);
    assert_eq!(token_client.balance(&client.address), amount);
    assert_eq!(token_client.balance(&sender), 990_000_000);

    let expected_root = hex_to_bytes32(&env, &sample.merkle.root_after_insert.hex);
    assert_eq!(client.get_merkle_root(), expected_root);
    assert!(client.is_known_root(&expected_root));
    assert_eq!(client.get_leaves(&0, &10), vec![&env, commitment.clone()]);
    assert_eq!(client.get_leaves(&5, &10), Vec::<BytesN<32>>::new(&env));

    let recipient = Address::from_str(&env, &sample.recipient_address);
    let root = hex_to_bytes32(&env, &sample.public_signals_hex[0]);
    let nullifier_hash = hex_to_bytes32(&env, &sample.public_signals_hex[1]);
    let proof = load_proof(&env, &sample.proof);

    assert!(!client.is_nullifier_used(&nullifier_hash));

    // Create classic trustline entry for the G-address recipient in Soroban testutils
    ensure_trustline(&env, &recipient, &sac_asset);

    // Disable all auths before claim to prove recipient.require_auth() is NOT called!
    env.mock_auths(&[]);

    client.claim(
        &proof,
        &root,
        &nullifier_hash,
        &recipient,
        &amount,
        &1u32,
        &0u32,
        &zero_tag,
    );
    // Capture ClaimEvent immediately after claim (subsequent contract calls reset env.events().all())
    let claim_events = env.events().all();

    assert!(client.is_nullifier_used(&nullifier_hash));
    assert_eq!(token_client.balance(&recipient), amount);
    assert_eq!(token_client.balance(&client.address), 0);

    // Verify ClaimEvent was emitted
    assert!(!claim_events.events().is_empty());

    // Double-claim with same nullifier must fail
    let dup_res = client.try_claim(
        &proof,
        &root,
        &nullifier_hash,
        &recipient,
        &amount,
        &1u32,
        &0u32,
        &zero_tag,
    );
    assert_eq!(dup_res, Err(Ok(VaultError::NullifierAlreadyUsed)));
}

#[test]
fn test_multi_claim_drop_3_slots_and_second_leaf_root_history() {
    let (env, client, sender, _, token_client, sac_asset) = setup_vault();
    let multi = load_multi_vector();

    let commitment = hex_to_bytes32(&env, &multi.commitment_hex);
    let escrow_tag = hex_to_bytes32(&env, &multi.escrow_tag_hex);
    let total_amount: i128 = multi.total_amount.parse().unwrap();
    let amount_per_claim: i128 = multi.amount_per_claim.parse().unwrap();

    let leaf_index = client.deposit(
        &sender,
        &commitment,
        &total_amount,
        &multi.total_claims,
        &multi.mode_tag,
        &escrow_tag,
    );
    assert_eq!(leaf_index, 0);
    let drop_root = hex_to_bytes32(&env, &multi.root_hex);
    assert_eq!(client.get_merkle_root(), drop_root);

    // Claim all 3 slots to distinct recipients with real Groth16 proofs
    for slot in &multi.slots {
        let recipient = Address::from_str(&env, &slot.recipient_address);
        let nullifier = hex_to_bytes32(&env, &slot.nullifier_hash_hex);
        let proof = load_proof(&env, &slot.proof);
        ensure_trustline(&env, &recipient, &sac_asset);

        client.claim(
            &proof,
            &drop_root,
            &nullifier,
            &recipient,
            &amount_per_claim,
            &multi.total_claims,
            &multi.mode_tag,
            &escrow_tag,
        );
        assert!(client.is_nullifier_used(&nullifier));
        assert_eq!(token_client.balance(&recipient), amount_per_claim);
    }

    assert_eq!(token_client.balance(&client.address), 0);

    // Double-claim slot 1 rejected
    let slot1 = &multi.slots[1];
    let dup = client.try_claim(
        &load_proof(&env, &slot1.proof),
        &drop_root,
        &hex_to_bytes32(&env, &slot1.nullifier_hash_hex),
        &Address::from_str(&env, &slot1.recipient_address),
        &amount_per_claim,
        &multi.total_claims,
        &multi.mode_tag,
        &escrow_tag,
    );
    assert_eq!(dup, Err(Ok(VaultError::NullifierAlreadyUsed)));

    // Deposit second leaf at index 1 and verify root history + leaf pagination + claim
    let sec = &multi.second_leaf;
    let sec_commit = hex_to_bytes32(&env, &sec.commitment_hex);
    let sec_escrow = hex_to_bytes32(&env, &sec.escrow_tag_hex);
    let sec_amt: i128 = sec.amount_per_claim.parse().unwrap();

    let idx2 = client.deposit(
        &sender,
        &sec_commit,
        &sec_amt,
        &sec.total_claims,
        &sec.mode_tag,
        &sec_escrow,
    );
    assert_eq!(idx2, sec.leaf_index);
    assert_eq!(client.get_leaf_count(), 2);
    assert_eq!(client.get_leaves(&0, &1), vec![&env, commitment]);
    assert_eq!(client.get_leaves(&1, &5), vec![&env, sec_commit]);

    let sec_root = hex_to_bytes32(&env, &sec.root_hex);
    assert_eq!(client.get_merkle_root(), sec_root);
    assert!(client.is_known_root(&drop_root));
    assert!(client.is_known_root(&sec_root));

    let sec_recipient = Address::from_str(&env, &sec.recipient_address);
    ensure_trustline(&env, &sec_recipient, &sac_asset);
    client.claim(
        &load_proof(&env, &sec.proof),
        &sec_root,
        &hex_to_bytes32(&env, &sec.nullifier_hash_hex),
        &sec_recipient,
        &sec_amt,
        &sec.total_claims,
        &sec.mode_tag,
        &sec_escrow,
    );
    assert_eq!(token_client.balance(&sec_recipient), sec_amt);
}

#[test]
fn test_security_rejections_frontrun_tampering_and_scalar_bounds() {
    let (env, client, sender, _, _, _) = setup_vault();
    let sample = load_sample_vector();

    let commitment = hex_to_bytes32(&env, &sample.commitment.hex);
    let zero_tag = BytesN::from_array(&env, &[0u8; 32]);
    let amount = 10_000_000i128;

    // Scalar >= BN254_FR_MODULUS rejected in deposit
    let modulus_bytes = BytesN::from_array(&env, &BN254_FR_MODULUS_BE);
    assert_eq!(
        client.try_deposit(&sender, &modulus_bytes, &amount, &1, &0, &zero_tag),
        Err(Ok(VaultError::ScalarOutOfRange))
    );
    assert_eq!(
        client.try_deposit(&sender, &commitment, &amount, &1, &0, &modulus_bytes),
        Err(Ok(VaultError::ScalarOutOfRange))
    );

    // Invalid amount / claims / mode rejected in deposit
    assert_eq!(
        client.try_deposit(&sender, &commitment, &0, &1, &0, &zero_tag),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        client.try_deposit(&sender, &commitment, &10_000_001, &2, &1, &zero_tag),
        Err(Ok(VaultError::InvalidAmount))
    );
    assert_eq!(
        client.try_deposit(&sender, &commitment, &amount, &101, &1, &zero_tag),
        Err(Ok(VaultError::InvalidTotalClaims))
    );
    assert_eq!(
        client.try_deposit(&sender, &commitment, &amount, &2, &0, &zero_tag),
        Err(Ok(VaultError::InvalidTotalClaims))
    );
    assert_eq!(
        client.try_deposit(&sender, &commitment, &amount, &1, &1, &zero_tag),
        Err(Ok(VaultError::InvalidTotalClaims))
    );
    assert_eq!(
        client.try_deposit(&sender, &commitment, &amount, &1, &2, &zero_tag),
        Err(Ok(VaultError::InvalidMode))
    );

    // Valid deposit
    client.deposit(&sender, &commitment, &amount, &1, &0, &zero_tag);

    // Duplicate commitment rejected
    assert_eq!(
        client.try_deposit(&sender, &commitment, &amount, &1, &0, &zero_tag),
        Err(Ok(VaultError::CommitmentAlreadyExists))
    );

    let root = hex_to_bytes32(&env, &sample.public_signals_hex[0]);
    let nullifier = hex_to_bytes32(&env, &sample.public_signals_hex[1]);
    let recipient = Address::from_str(&env, &sample.recipient_address);
    let proof = load_proof(&env, &sample.proof);

    // Frontrun attempt (wrong recipient) rejected
    let attacker = Address::generate(&env);
    assert_eq!(
        client.try_claim(&proof, &root, &nullifier, &attacker, &amount, &1, &0, &zero_tag),
        Err(Ok(VaultError::InvalidProof))
    );

    // Tampered amount rejected
    assert_eq!(
        client.try_claim(
            &proof,
            &root,
            &nullifier,
            &recipient,
            &(amount + 1),
            &1,
            &0,
            &zero_tag
        ),
        Err(Ok(VaultError::InvalidProof))
    );

    // Tampered escrow_tag rejected
    let bad_tag = BytesN::from_array(&env, &[1u8; 32]);
    assert_eq!(
        client.try_claim(&proof, &root, &nullifier, &recipient, &amount, &1, &0, &bad_tag),
        Err(Ok(VaultError::InvalidProof))
    );

    // Unknown root rejected
    let fake_root = BytesN::from_array(&env, &[2u8; 32]);
    assert_eq!(
        client.try_claim(&proof, &fake_root, &nullifier, &recipient, &amount, &1, &0, &zero_tag),
        Err(Ok(VaultError::UnknownRoot))
    );

    // >= BN254_FR_MODULUS rejected in claim
    assert_eq!(
        client.try_claim(
            &proof,
            &modulus_bytes,
            &nullifier,
            &recipient,
            &amount,
            &1,
            &0,
            &zero_tag
        ),
        Err(Ok(VaultError::ScalarOutOfRange))
    );
    assert_eq!(
        client.try_claim(
            &proof,
            &root,
            &modulus_bytes,
            &recipient,
            &amount,
            &1,
            &0,
            &zero_tag
        ),
        Err(Ok(VaultError::ScalarOutOfRange))
    );
    assert_eq!(
        client.try_claim(
            &proof,
            &root,
            &nullifier,
            &recipient,
            &amount,
            &1,
            &0,
            &modulus_bytes
        ),
        Err(Ok(VaultError::ScalarOutOfRange))
    );

    // Zero / malformed proof.a rejected cleanly without trapping
    let zero_proof = Groth16Proof {
        a: Bn254G1Affine::from_bytes(BytesN::from_array(&env, &[0u8; 64])),
        b: proof.b.clone(),
        c: proof.c.clone(),
    };
    assert_eq!(
        client.try_claim(&zero_proof, &root, &nullifier, &recipient, &amount, &1, &0, &zero_tag),
        Err(Ok(VaultError::InvalidProof))
    );

    // Corrupted proof.c (not on curve) rejected cleanly
    let mut bad_c = proof.c.to_array();
    bad_c[63] ^= 0xff;
    let bad_c_proof = Groth16Proof {
        a: proof.a.clone(),
        b: proof.b.clone(),
        c: Bn254G1Affine::from_bytes(BytesN::from_array(&env, &bad_c)),
    };
    assert_eq!(
        client.try_claim(&bad_c_proof, &root, &nullifier, &recipient, &amount, &1, &0, &zero_tag),
        Err(Ok(VaultError::InvalidProof))
    );
}

#[test]
fn test_reflector_oracle_price_handles_some_and_none() {
    let (env, client, _, token_id, _, _) = setup_vault();
    let oracle_id = env.register(MockReflectorOracle, ());

    let eur = Symbol::new(&env, "EUR");
    let try_sym = Symbol::new(&env, "TRY");

    assert_eq!(
        client.get_oracle_price(&oracle_id, &eur),
        Some(108_500_000_000_000)
    );
    assert_eq!(client.get_oracle_price(&oracle_id, &try_sym), None);

    // Non-oracle contract address returns None cleanly without trapping
    assert_eq!(client.get_oracle_price(&token_id, &eur), None);
}

#[test]
fn test_amount_per_claim_u64_bounds() {
    let (env, client, sender, token_id, token_client, _) = setup_vault();
    let sample = load_sample_vector();
    let commitment = hex_to_bytes32(&env, &sample.commitment.hex);
    let zero_tag = BytesN::from_array(&env, &[0u8; 32]);

    let over_u64 = (u64::MAX as i128) + 1;

    // deposit() rejects amount_per_claim = u64::MAX + 1 for total_claims = 1 (mode 0)
    assert_eq!(
        client.try_deposit(&sender, &commitment, &over_u64, &1, &0, &zero_tag),
        Err(Ok(VaultError::InvalidAmount))
    );

    // deposit() rejects amount_per_claim = u64::MAX + 1 for total_claims = 2 (mode 1)
    assert_eq!(
        client.try_deposit(&sender, &commitment, &(over_u64 * 2), &2, &1, &zero_tag),
        Err(Ok(VaultError::InvalidAmount))
    );

    // claim() rejects amount_per_claim = u64::MAX + 1 before proof/root checks
    let recipient = Address::from_str(&env, &sample.recipient_address);
    let root = hex_to_bytes32(&env, &sample.public_signals_hex[0]);
    let nullifier_hash = hex_to_bytes32(&env, &sample.public_signals_hex[1]);
    let proof = load_proof(&env, &sample.proof);
    assert_eq!(
        client.try_claim(
            &proof,
            &root,
            &nullifier_hash,
            &recipient,
            &over_u64,
            &1,
            &0,
            &zero_tag
        ),
        Err(Ok(VaultError::InvalidAmount))
    );

    // Boundary acceptance: deposit() accepts amount_per_claim = u64::MAX (total_claims = 1)
    let max_u64 = u64::MAX as i128;
    let token_admin_client = StellarAssetClient::new(&env, &token_id);
    token_admin_client.mint(&sender, &max_u64);
    let max_commitment = BytesN::from_array(&env, &[7u8; 32]);

    let leaf_index = client.deposit(&sender, &max_commitment, &max_u64, &1, &0, &zero_tag);
    assert_eq!(leaf_index, 0);
    assert_eq!(token_client.balance(&client.address), max_u64);
    let meta = client.get_note_metadata(&max_commitment).unwrap();
    assert_eq!(meta.amount_per_claim, max_u64);
    assert_eq!(meta.total_claims, 1);
    assert_eq!(meta.mode, 0);
}

#[test]
fn test_persistent_ttl_max_and_get_leaves_panics_on_missing_leaf() {
    let (env, client, sender, _, _, sac_asset) = setup_vault();
    let sample = load_sample_vector();

    let commitment = hex_to_bytes32(&env, &sample.commitment.hex);
    let zero_tag = BytesN::from_array(&env, &[0u8; 32]);
    let amount = 10_000_000i128;

    let idx0 = client.deposit(&sender, &commitment, &amount, &1u32, &0u32, &zero_tag);
    assert_eq!(idx0, 0);

    let recipient = Address::from_str(&env, &sample.recipient_address);
    let root = hex_to_bytes32(&env, &sample.public_signals_hex[0]);
    let nullifier_hash = hex_to_bytes32(&env, &sample.public_signals_hex[1]);
    let proof = load_proof(&env, &sample.proof);
    ensure_trustline(&env, &recipient, &sac_asset);

    client.claim(
        &proof,
        &root,
        &nullifier_hash,
        &recipient,
        &amount,
        &1u32,
        &0u32,
        &zero_tag,
    );

    // Verify Leaf(0), NoteMeta(commitment), and Nullifier(nullifier_hash) all received max_ttl()
    env.as_contract(&client.address, || {
        let max_ttl = env.storage().max_ttl();
        assert_eq!(env.storage().persistent().get_ttl(&DataKey::Leaf(0)), max_ttl);
        assert_eq!(
            env.storage()
                .persistent()
                .get_ttl(&DataKey::NoteMeta(commitment.clone())),
            max_ttl
        );
        assert_eq!(
            env.storage()
                .persistent()
                .get_ttl(&DataKey::Nullifier(nullifier_hash.clone())),
            max_ttl
        );
    });

    // Deposit a second leaf so leaf_count == 2
    let commitment2 = BytesN::from_array(&env, &[9u8; 32]);
    let idx1 = client.deposit(&sender, &commitment2, &amount, &1u32, &0u32, &zero_tag);
    assert_eq!(idx1, 1);
    assert_eq!(
        client.get_leaves(&0, &2),
        vec![&env, commitment, commitment2]
    );

    // Remove Leaf(0) while leaf_count == 2; get_leaves must panic rather than silently shifting indices
    env.as_contract(&client.address, || {
        env.storage().persistent().remove(&DataKey::Leaf(0));
    });
    assert!(client.try_get_leaves(&0, &2).is_err());
}
