import {
  Cavos,
  CavosStellar,
  InMemoryWalletRegistry,
  type ExecuteOptions,
  type Identity,
} from "@cavos/kit";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import {
  CAVOS_APP_ID,
  STELLAR_TESTNET_HORIZON_URL,
  STELLAR_TESTNET_RPC_URL,
  TESTNET_USDC_ASSET_CODE,
  TESTNET_USDC_ASSET_ISSUER,
} from "./constants";
import { createFundedTestnetKeypair, fundWithFriendbot } from "./friendbot";

export interface ConnectCavosOptions {
  userId?: string;
  email?: string;
  appSalt?: string;
  appId?: string;
  sourceKeypair?: Keypair;
}

export interface CavosSessionHandle {
  provider: "cavos-hosted" | "cavos-self-funded";
  wallet: CavosStellar;
  address: string;
  feeMode: ExecuteOptions["fee"];
  sourceKeypair?: Keypair;
  ensureReady(): Promise<void>;
  ensureUsdcTrustline(): Promise<void>;
  invokeContract(params: {
    contractId: string;
    method: string;
    args: Array<xdr.ScVal | unknown>;
  }): Promise<{ txHash: string }>;
  signXdr(unsignedXdr: string): Promise<string>;
}

const FALLBACK_SOURCE_STORAGE_KEY = "veilcash:cavos:testnet-funder";
const sharedInMemoryRegistry = new InMemoryWalletRegistry();

function loadOrGenerateSessionFunder(): Keypair | null {
  if (typeof window === "undefined" || !window.sessionStorage) {
    return null;
  }
  const existing = window.sessionStorage.getItem(FALLBACK_SOURCE_STORAGE_KEY);
  if (existing) {
    try {
      return Keypair.fromSecret(existing);
    } catch {
      window.sessionStorage.removeItem(FALLBACK_SOURCE_STORAGE_KEY);
    }
  }
  const kp = Keypair.random();
  window.sessionStorage.setItem(FALLBACK_SOURCE_STORAGE_KEY, kp.secret());
  return kp;
}

async function resolveFallbackFunder(explicit?: Keypair): Promise<Keypair> {
  if (explicit) {
    await fundWithFriendbot(explicit.publicKey());
    return explicit;
  }
  const stored = loadOrGenerateSessionFunder();
  if (stored) {
    await fundWithFriendbot(stored.publicKey());
    return stored;
  }
  return createFundedTestnetKeypair();
}

export async function connectCavosWallet(
  options: ConnectCavosOptions = {},
): Promise<CavosSessionHandle> {
  const appId = options.appId ?? CAVOS_APP_ID;
  const appSalt = options.appSalt ?? "veilcash-v1";
  const userId =
    options.userId ??
    `veilcash-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Date.now()}`;
  const identity: Identity = {
    userId,
    email: options.email,
    provider: "email",
  };

  if (appId) {
    const session = await Cavos.connect({
      chains: ["stellar"],
      defaultChain: "stellar",
      network: "testnet",
      appSalt,
      identity,
      appId,
      rpcUrls: { stellar: STELLAR_TESTNET_RPC_URL },
    });
    const stellar = session.wallet("stellar") as CavosStellar;
    return createHandle("cavos-hosted", stellar, "sponsored");
  }

  // Self-funded Testnet fallback when NEXT_PUBLIC_CAVOS_APP_ID is unset
  const sourceKeypair = await resolveFallbackFunder(options.sourceKeypair);
  const session = await Cavos.connect({
    chains: ["stellar"],
    defaultChain: "stellar",
    network: "testnet",
    appSalt,
    identity,
    stellarSourceKeypair: sourceKeypair,
    vault: false,
    registry: sharedInMemoryRegistry,
    rpcUrls: { stellar: STELLAR_TESTNET_RPC_URL },
  });
  const stellar = session.wallet("stellar") as CavosStellar;
  return createHandle("cavos-self-funded", stellar, "self", sourceKeypair);
}

function createHandle(
  provider: "cavos-hosted" | "cavos-self-funded",
  wallet: CavosStellar,
  feeMode: ExecuteOptions["fee"],
  sourceKeypair?: Keypair,
): CavosSessionHandle {
  const ensureReady = async () => {
    if (wallet.status === "undeployed") {
      await wallet.create();
    }
    if (provider === "cavos-self-funded") {
      await fundWithFriendbot(wallet.address, undefined, STELLAR_TESTNET_HORIZON_URL);
    }
  };

  const ensureUsdcTrustline = async () => {
    await ensureReady();
    try {
      const bal = await wallet.tokenBalance({
        code: TESTNET_USDC_ASSET_CODE,
        issuer: TESTNET_USDC_ASSET_ISSUER,
      });
      if (bal !== "0") {
        return;
      }
    } catch {
      // Proceed to open trustline if tokenBalance query indicates missing trustline
    }
    try {
      await wallet.addTrustline(
        { code: TESTNET_USDC_ASSET_CODE, issuer: TESTNET_USDC_ASSET_ISSUER },
        { fee: feeMode },
      );
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      const isAlreadyExists =
        msg.includes("op_already_exists") ||
        msg.includes("already exists") ||
        msg.includes("trustline already exists") ||
        msg.includes("already has a trustline");
      if (!isAlreadyExists) {
        try {
          const bal = await wallet.tokenBalance({
            code: TESTNET_USDC_ASSET_CODE,
            issuer: TESTNET_USDC_ASSET_ISSUER,
          });
          if (Number(bal) > 0) {
            return;
          }
        } catch {
          // Trustline still unconfirmed; rethrow original error below
        }
        throw err;
      }
    }
  };

  return {
    provider,
    wallet,
    address: wallet.address,
    feeMode,
    sourceKeypair,
    ensureReady,
    ensureUsdcTrustline,
    async invokeContract({ contractId, method, args }) {
      await ensureReady();
      const txHash = await wallet.invokeContract({
        contractId,
        method,
        args,
        opts: { fee: feeMode },
      });
      return { txHash };
    },
    async signXdr(unsignedXdr: string) {
      return wallet.signXdr(unsignedXdr);
    },
  };
}
