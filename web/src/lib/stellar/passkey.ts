import { Contract, Keypair, Transaction, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { AssembledTransaction } from "@stellar/stellar-sdk/contract";
import { PasskeyKit } from "passkey-kit";
import { LocalStorageAdapter } from "passkey-kit/storage";
import {
  PASSKEY_KIT_WALLET_WASM_HASH,
  PASSKEY_RELAYER_URL,
  STELLAR_TESTNET_HORIZON_URL,
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
} from "./constants";
import { createFundedTestnetKeypair, fundWithFriendbot } from "./friendbot";
import { submitAndPollTransaction } from "./rpc";

const PASSKEY_FUNDER_STORAGE_KEY = "veilcash:passkey:testnet-funder";

export interface PasskeySessionHandle {
  provider: "passkey";
  kit: PasskeyKit;
  contractId: string;
  keyIdBase64: string;
  funderKeypair: Keypair;
  signAssembledTransaction<T>(tx: AssembledTransaction<T>): Promise<AssembledTransaction<T>>;
  signAndSubmitContractCall(params: {
    contractId: string;
    method: string;
    args: xdr.ScVal[];
  }): Promise<{ txHash: string }>;
  disconnect(): void;
}

function assertBrowserEnvironment(): void {
  if (typeof window === "undefined") {
    throw new Error("PasskeyKit requires a browser environment with WebAuthn.");
  }
}

async function resolvePasskeyFunder(explicit?: Keypair): Promise<Keypair> {
  if (explicit) {
    await fundWithFriendbot(explicit.publicKey());
    return explicit;
  }
  if (typeof window !== "undefined" && window.localStorage) {
    const saved = window.localStorage.getItem(PASSKEY_FUNDER_STORAGE_KEY);
    if (saved) {
      try {
        const kp = Keypair.fromSecret(saved);
        await fundWithFriendbot(kp.publicKey());
        return kp;
      } catch {
        window.localStorage.removeItem(PASSKEY_FUNDER_STORAGE_KEY);
      }
    }
  }
  const fresh = await createFundedTestnetKeypair();
  if (typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem(PASSKEY_FUNDER_STORAGE_KEY, fresh.secret());
  }
  return fresh;
}

async function submitFeeBumpedSignedTx(
  signedInnerXdr: string,
  funderKeypair: Keypair,
  rpcUrl: string,
  networkPassphrase: string,
): Promise<string> {
  const innerTx = TransactionBuilder.fromXDR(signedInnerXdr, networkPassphrase) as Transaction;
  const feeBump = TransactionBuilder.buildFeeBumpTransaction(
    funderKeypair,
    "2000000",
    innerTx,
    networkPassphrase,
  );
  feeBump.sign(funderKeypair);
  const res = await submitAndPollTransaction(feeBump.toXDR(), {
    rpcUrl,
    networkPassphrase,
  });
  if (res.status !== "SUCCESS") {
    throw new Error(res.errorMessage ?? `Fee-bumped Passkey tx failed (${res.hash}).`);
  }
  return res.hash;
}

export async function createOrConnectPasskeyWallet(options?: {
  appName?: string;
  userName?: string;
  keyId?: string;
  funderKeypair?: Keypair;
  relayerUrl?: string;
}): Promise<PasskeySessionHandle> {
  assertBrowserEnvironment();
  const funderKeypair = await resolvePasskeyFunder(options?.funderKeypair);
  const relayerUrl = options?.relayerUrl ?? PASSKEY_RELAYER_URL;

  const kit = new PasskeyKit({
    rpcUrl: STELLAR_TESTNET_RPC_URL,
    networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
    walletWasmHash: PASSKEY_KIT_WALLET_WASM_HASH,
    horizonUrl: STELLAR_TESTNET_HORIZON_URL,
    deploySource: funderKeypair.secret(),
    restoreSource: funderKeypair.secret(),
    storage: new LocalStorageAdapter(),
  });

  let contractId: string;
  let keyIdBase64: string;
  let isKitConnected = false;

  if (options?.keyId) {
    const connected = await kit.connectWallet({ keyId: options.keyId });
    contractId = connected.contractId;
    keyIdBase64 = connected.keyIdBase64;
    isKitConnected = true;
  } else {
    const storage = new LocalStorageAdapter();
    const existing = await storage.getAll();
    if (existing.length > 0) {
      const connected = await kit.connectWallet({ keyId: existing[0].keyId });
      contractId = connected.contractId;
      keyIdBase64 = connected.keyIdBase64;
      isKitConnected = true;
    } else {
      const created = await kit.createWallet(
        options?.appName ?? "VeilCash",
        options?.userName ?? "veilcash-user",
      );
      let deployHash: string;
      if (relayerUrl) {
        const resp = await fetch(`${relayerUrl.replace(/\/+$/, "")}/send`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ xdr: created.signedTx }),
        });
        if (!resp.ok) {
          throw new Error(`Passkey relayer failed (${resp.status}).`);
        }
        const json = (await resp.json()) as { hash: string };
        deployHash = json.hash;
      } else {
        deployHash = await submitFeeBumpedSignedTx(
          created.signedTx,
          funderKeypair,
          STELLAR_TESTNET_RPC_URL,
          STELLAR_TESTNET_NETWORK_PASSPHRASE,
        );
      }

      await kit.confirmWalletCreation(created, deployHash);
      // Avoid a redundant third WebAuthn prompt right after create + genesis bind.
      contractId = created.contractId;
      keyIdBase64 = created.keyIdBase64;
    }
  }

  const ensureKitConnected = async () => {
    if (!isKitConnected) {
      await kit.connectWallet({ keyId: keyIdBase64 });
      isKitConnected = true;
    }
  };

  return {
    provider: "passkey",
    kit,
    contractId,
    keyIdBase64,
    funderKeypair,
    async signAssembledTransaction<T>(tx: AssembledTransaction<T>) {
      await ensureKitConnected();
      return kit.sign(tx);
    },
    async signAndSubmitContractCall({ contractId: targetContract, method, args }) {
      await ensureKitConnected();
      const contract = new Contract(targetContract);
      const op = contract.call(method, ...args);
      const assembled = await AssembledTransaction.buildWithOp(op, {
        contractId: targetContract,
        method,
        args,
        networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
        rpcUrl: STELLAR_TESTNET_RPC_URL,
        publicKey: funderKeypair.publicKey(),
        parseResultXdr: (retval) => retval,
      });

      const signedAssembled = await kit.sign(assembled);
      if (!signedAssembled.built) {
        throw new Error("PasskeyKit.sign returned an AssembledTransaction without a built tx.");
      }
      signedAssembled.built.sign(funderKeypair);

      const res = await submitAndPollTransaction(signedAssembled.built.toXDR(), {
        rpcUrl: STELLAR_TESTNET_RPC_URL,
        networkPassphrase: STELLAR_TESTNET_NETWORK_PASSPHRASE,
      });
      if (res.status !== "SUCCESS") {
        throw new Error(res.errorMessage ?? `Passkey contract call failed (${res.hash}).`);
      }
      return { txHash: res.hash };
    },
    disconnect() {
      isKitConnected = false;
      kit.disconnect();
    },
  };
}
