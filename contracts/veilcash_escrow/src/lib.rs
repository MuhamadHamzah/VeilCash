#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient,
    Address, BytesN, Env, String,
};

const PERSISTENT_LIFETIME_THRESHOLD: u32 = 17_280;
const PERSISTENT_BUMP_AMOUNT: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EscrowError {
    EscrowAlreadyInitialized = 1,
    EscrowNotFound = 2,
    AmountCannotBeZero = 3,
    EmptyMilestoneTitle = 4,
    EscrowAlreadyFunded = 5,
    EscrowAlreadyReleased = 6,
    InsufficientFundsForEscrowFunding = 7,
    OnlyServiceProviderCanChangeStatus = 8,
    EmptyMilestoneStatus = 9,
    OnlyApproverCanApprove = 10,
    EscrowNotFunded = 11,
    MilestoneAlreadyApproved = 12,
    OnlyReleaseSignerCanRelease = 13,
    EscrowNotCompleted = 14,
    EscrowBalanceNotEnough = 15,
}

#[derive(Clone, Debug, Eq, PartialEq)]
#[contracttype]
pub struct EscrowData {
    pub id: BytesN<32>,
    pub creator: Address,
    pub approver: Address,
    pub recipient: Address,
    pub token: Address,
    pub amount: i128,
    pub milestone_title: String,
    pub status: String,
    pub funded: bool,
    pub approved: bool,
    pub released: bool,
}

#[contracttype]
pub enum DataKey {
    Escrow(BytesN<32>),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowInitializedEvent {
    #[topic]
    pub id: BytesN<32>,
    pub creator: Address,
    pub approver: Address,
    pub recipient: Address,
    pub token: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowFundedEvent {
    #[topic]
    pub id: BytesN<32>,
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneStatusChangedEvent {
    #[topic]
    pub id: BytesN<32>,
    pub service_provider: Address,
    pub status: String,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MilestoneApprovedEvent {
    #[topic]
    pub id: BytesN<32>,
    pub approver: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowReleasedEvent {
    #[topic]
    pub id: BytesN<32>,
    pub caller: Address,
    pub recipient: Address,
    pub amount: i128,
}

fn save_escrow(env: &Env, escrow: &EscrowData) {
    let key = DataKey::Escrow(escrow.id.clone());
    env.storage().persistent().set(&key, escrow);
    env.storage().persistent().extend_ttl(
        &key,
        PERSISTENT_LIFETIME_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
}

fn load_escrow(env: &Env, id: &BytesN<32>) -> Result<EscrowData, EscrowError> {
    let key = DataKey::Escrow(id.clone());
    let escrow: EscrowData = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(EscrowError::EscrowNotFound)?;
    env.storage().persistent().extend_ttl(
        &key,
        PERSISTENT_LIFETIME_THRESHOLD,
        PERSISTENT_BUMP_AMOUNT,
    );
    Ok(escrow)
}

#[contract]
pub struct VeilCashEscrow;

#[contractimpl]
impl VeilCashEscrow {
    #[allow(clippy::too_many_arguments)]
    pub fn initialize_escrow(
        env: Env,
        id: BytesN<32>,
        creator: Address,
        approver: Address,
        recipient: Address,
        token: Address,
        amount: i128,
        milestone_title: String,
    ) -> Result<EscrowData, EscrowError> {
        creator.require_auth();

        let key = DataKey::Escrow(id.clone());
        if env.storage().persistent().has(&key) {
            return Err(EscrowError::EscrowAlreadyInitialized);
        }
        if amount <= 0 {
            return Err(EscrowError::AmountCannotBeZero);
        }
        if milestone_title.is_empty() {
            return Err(EscrowError::EmptyMilestoneTitle);
        }

        let escrow = EscrowData {
            id: id.clone(),
            creator: creator.clone(),
            approver: approver.clone(),
            recipient: recipient.clone(),
            token: token.clone(),
            amount,
            milestone_title,
            status: String::from_str(&env, ""),
            funded: false,
            approved: false,
            released: false,
        };

        save_escrow(&env, &escrow);

        EscrowInitializedEvent {
            id,
            creator,
            approver,
            recipient,
            token,
            amount,
        }
        .publish(&env);

        Ok(escrow)
    }

    pub fn fund_escrow(env: Env, id: BytesN<32>, from: Address) -> Result<(), EscrowError> {
        from.require_auth();

        let mut escrow = load_escrow(&env, &id)?;
        if escrow.released {
            return Err(EscrowError::EscrowAlreadyReleased);
        }
        if escrow.funded {
            return Err(EscrowError::EscrowAlreadyFunded);
        }

        let token_client = TokenClient::new(&env, &escrow.token);
        if token_client.balance(&from) < escrow.amount {
            return Err(EscrowError::InsufficientFundsForEscrowFunding);
        }

        // CEI: update state before external token transfer
        escrow.funded = true;
        save_escrow(&env, &escrow);

        token_client.transfer(&from, &env.current_contract_address(), &escrow.amount);

        EscrowFundedEvent {
            id,
            from,
            amount: escrow.amount,
        }
        .publish(&env);

        Ok(())
    }

    pub fn change_milestone_status(
        env: Env,
        id: BytesN<32>,
        service_provider: Address,
        status: String,
    ) -> Result<(), EscrowError> {
        let mut escrow = load_escrow(&env, &id)?;
        if service_provider != escrow.recipient {
            return Err(EscrowError::OnlyServiceProviderCanChangeStatus);
        }
        service_provider.require_auth();

        if escrow.released {
            return Err(EscrowError::EscrowAlreadyReleased);
        }
        if escrow.approved {
            return Err(EscrowError::MilestoneAlreadyApproved);
        }
        if status.is_empty() {
            return Err(EscrowError::EmptyMilestoneStatus);
        }

        escrow.status = status.clone();
        save_escrow(&env, &escrow);

        MilestoneStatusChangedEvent {
            id,
            service_provider,
            status,
        }
        .publish(&env);

        Ok(())
    }

    pub fn approve_milestone(
        env: Env,
        id: BytesN<32>,
        approver: Address,
    ) -> Result<(), EscrowError> {
        let mut escrow = load_escrow(&env, &id)?;
        if approver != escrow.approver {
            return Err(EscrowError::OnlyApproverCanApprove);
        }
        approver.require_auth();

        if !escrow.funded {
            return Err(EscrowError::EscrowNotFunded);
        }
        if escrow.released {
            return Err(EscrowError::EscrowAlreadyReleased);
        }
        if escrow.approved {
            return Err(EscrowError::MilestoneAlreadyApproved);
        }
        if escrow.status.is_empty() {
            return Err(EscrowError::EmptyMilestoneStatus);
        }

        escrow.approved = true;
        save_escrow(&env, &escrow);

        MilestoneApprovedEvent { id, approver }.publish(&env);

        Ok(())
    }

    pub fn release_funds(env: Env, id: BytesN<32>, caller: Address) -> Result<(), EscrowError> {
        let mut escrow = load_escrow(&env, &id)?;
        if caller != escrow.approver {
            return Err(EscrowError::OnlyReleaseSignerCanRelease);
        }
        caller.require_auth();

        if escrow.released {
            return Err(EscrowError::EscrowAlreadyReleased);
        }
        if !escrow.funded {
            return Err(EscrowError::EscrowNotFunded);
        }
        if !escrow.approved {
            return Err(EscrowError::EscrowNotCompleted);
        }

        let token_client = TokenClient::new(&env, &escrow.token);
        let contract_addr = env.current_contract_address();
        if token_client.balance(&contract_addr) < escrow.amount {
            return Err(EscrowError::EscrowBalanceNotEnough);
        }

        // CEI: mark released before external token transfer
        escrow.released = true;
        save_escrow(&env, &escrow);

        token_client.transfer(&contract_addr, &escrow.recipient, &escrow.amount);

        EscrowReleasedEvent {
            id,
            caller,
            recipient: escrow.recipient,
            amount: escrow.amount,
        }
        .publish(&env);

        Ok(())
    }

    pub fn get_escrow(env: Env, id: BytesN<32>) -> Option<EscrowData> {
        env.storage().persistent().get(&DataKey::Escrow(id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, MockAuth, MockAuthInvoke},
        token::{StellarAssetClient, TokenClient},
        Env, IntoVal,
    };

    fn setup_escrow_env() -> (
        Env,
        VeilCashEscrowClient<'static>,
        Address,
        Address,
        Address,
        Address,
        TokenClient<'static>,
        StellarAssetClient<'static>,
    ) {
        let env = Env::default();
        env.mock_all_auths();

        let token_admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(token_admin);
        let token_id = sac.address();
        let token_client = TokenClient::new(&env, &token_id);
        let token_admin_client = StellarAssetClient::new(&env, &token_id);

        let escrow_contract_id = env.register(VeilCashEscrow, ());
        let client = VeilCashEscrowClient::new(&env, &escrow_contract_id);

        let creator = Address::generate(&env);
        let approver = Address::generate(&env);
        let recipient = Address::generate(&env);

        token_admin_client.mint(&creator, &100_000_000);

        (
            env,
            client,
            creator,
            approver,
            recipient,
            token_id,
            token_client,
            token_admin_client,
        )
    }

    #[test]
    fn test_escrow_full_lifecycle() {
        let (env, client, creator, approver, recipient, token_id, token_client, _) =
            setup_escrow_env();
        let id = BytesN::from_array(&env, &[7u8; 32]);
        let amount = 50_000_000i128; // 5 USDC
        let title = String::from_str(&env, "Design & ZK Integration");

        assert!(client.get_escrow(&id).is_none());

        let created = client.initialize_escrow(
            &id,
            &creator,
            &approver,
            &recipient,
            &token_id,
            &amount,
            &title,
        );
        assert_eq!(created.id, id);
        assert!(!created.funded);
        assert!(!created.approved);
        assert!(!created.released);
        assert!(created.status.is_empty());

        client.fund_escrow(&id, &creator);
        assert_eq!(token_client.balance(&creator), 50_000_000);
        assert_eq!(token_client.balance(&client.address), 50_000_000);

        let after_fund = client.get_escrow(&id).unwrap();
        assert!(after_fund.funded);
        assert!(!after_fund.approved);

        let status = String::from_str(&env, "completed");
        client.change_milestone_status(&id, &recipient, &status);
        let after_status = client.get_escrow(&id).unwrap();
        assert_eq!(after_status.status, status);

        client.approve_milestone(&id, &approver);
        let after_approve = client.get_escrow(&id).unwrap();
        assert!(after_approve.approved);
        assert!(!after_approve.released);

        client.release_funds(&id, &approver);
        let after_release = client.get_escrow(&id).unwrap();
        assert!(after_release.released);
        assert_eq!(token_client.balance(&client.address), 0);
        assert_eq!(token_client.balance(&recipient), 50_000_000);
    }

    #[test]
    fn test_escrow_precondition_and_role_rejections() {
        let (env, client, creator, approver, recipient, token_id, _, _) = setup_escrow_env();
        let id = BytesN::from_array(&env, &[9u8; 32]);
        let title = String::from_str(&env, "Milestone 1");

        // Zero amount rejected
        let res_zero = client.try_initialize_escrow(
            &id,
            &creator,
            &approver,
            &recipient,
            &token_id,
            &0,
            &title,
        );
        assert_eq!(res_zero, Err(Ok(EscrowError::AmountCannotBeZero)));

        // Empty title rejected
        let res_empty_title = client.try_initialize_escrow(
            &id,
            &creator,
            &approver,
            &recipient,
            &token_id,
            &10_000_000,
            &String::from_str(&env, ""),
        );
        assert_eq!(res_empty_title, Err(Ok(EscrowError::EmptyMilestoneTitle)));

        // Valid init
        client.initialize_escrow(
            &id,
            &creator,
            &approver,
            &recipient,
            &token_id,
            &10_000_000,
            &title,
        );

        // Duplicate init rejected
        let res_dup = client.try_initialize_escrow(
            &id,
            &creator,
            &approver,
            &recipient,
            &token_id,
            &10_000_000,
            &title,
        );
        assert_eq!(res_dup, Err(Ok(EscrowError::EscrowAlreadyInitialized)));

        // Approve before funding rejected
        assert_eq!(
            client.try_approve_milestone(&id, &approver),
            Err(Ok(EscrowError::EscrowNotFunded))
        );

        // Release before funding rejected
        assert_eq!(
            client.try_release_funds(&id, &approver),
            Err(Ok(EscrowError::EscrowNotFunded))
        );

        // Insufficient balance funding rejected
        let broke = Address::generate(&env);
        assert_eq!(
            client.try_fund_escrow(&id, &broke),
            Err(Ok(EscrowError::InsufficientFundsForEscrowFunding))
        );

        // Valid fund
        client.fund_escrow(&id, &creator);

        // Double fund rejected
        assert_eq!(
            client.try_fund_escrow(&id, &creator),
            Err(Ok(EscrowError::EscrowAlreadyFunded))
        );

        // Approve with empty status rejected
        assert_eq!(
            client.try_approve_milestone(&id, &approver),
            Err(Ok(EscrowError::EmptyMilestoneStatus))
        );

        // Non-provider cannot change status
        assert_eq!(
            client.try_change_milestone_status(
                &id,
                &creator,
                &String::from_str(&env, "completed"),
            ),
            Err(Ok(EscrowError::OnlyServiceProviderCanChangeStatus))
        );

        // Empty status rejected
        assert_eq!(
            client.try_change_milestone_status(&id, &recipient, &String::from_str(&env, "")),
            Err(Ok(EscrowError::EmptyMilestoneStatus))
        );

        // Provider updates status
        client.change_milestone_status(&id, &recipient, &String::from_str(&env, "delivered"));

        // Release before approval rejected
        assert_eq!(
            client.try_release_funds(&id, &approver),
            Err(Ok(EscrowError::EscrowNotCompleted))
        );

        // Non-approver cannot approve
        assert_eq!(
            client.try_approve_milestone(&id, &creator),
            Err(Ok(EscrowError::OnlyApproverCanApprove))
        );

        // Approve
        client.approve_milestone(&id, &approver);

        // Double approve rejected
        assert_eq!(
            client.try_approve_milestone(&id, &approver),
            Err(Ok(EscrowError::MilestoneAlreadyApproved))
        );

        // Non-approver cannot release
        assert_eq!(
            client.try_release_funds(&id, &recipient),
            Err(Ok(EscrowError::OnlyReleaseSignerCanRelease))
        );

        // Valid release
        client.release_funds(&id, &approver);

        // Double release rejected
        assert_eq!(
            client.try_release_funds(&id, &approver),
            Err(Ok(EscrowError::EscrowAlreadyReleased))
        );
    }

    #[test]
    fn test_escrow_auth_enforcement() {
        let env = Env::default();
        let token_admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(token_admin);
        let token_id = sac.address();
        let escrow_contract_id = env.register(VeilCashEscrow, ());
        let client = VeilCashEscrowClient::new(&env, &escrow_contract_id);

        let creator = Address::generate(&env);
        let approver = Address::generate(&env);
        let recipient = Address::generate(&env);
        let id = BytesN::from_array(&env, &[11u8; 32]);
        let title = String::from_str(&env, "Auth check");

        // Without auth, initialize_escrow must fail
        assert!(client
            .try_initialize_escrow(
                &id,
                &creator,
                &approver,
                &recipient,
                &token_id,
                &10_000_000,
                &title,
            )
            .is_err());

        // With creator mock auth, initialize succeeds
        client
            .mock_auths(&[MockAuth {
                address: &creator,
                invoke: &MockAuthInvoke {
                    contract: &escrow_contract_id,
                    fn_name: "initialize_escrow",
                    args: (
                        id.clone(),
                        creator.clone(),
                        approver.clone(),
                        recipient.clone(),
                        token_id.clone(),
                        10_000_000i128,
                        title.clone(),
                    )
                        .into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .initialize_escrow(
                &id,
                &creator,
                &approver,
                &recipient,
                &token_id,
                &10_000_000,
                &title,
            );
    }
}
