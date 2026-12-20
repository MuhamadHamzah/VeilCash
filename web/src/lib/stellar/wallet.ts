import { xdr } from "@stellar/stellar-sdk";
import { connectCavosWallet, type ConnectCavosOptions } from "./cavos";
import { createOrConnectPasskeyWallet } from "./passkey";

export type WalletProviderKind = "cavos-hosted" | "cavos-self-funded" | "passkey";

export interface SeedlessWalletSession {
  provider: WalletProviderKind;
  address: string;
  addressType: "G" | "C";
  status: "undeployed" | "ready" | "needs-device-approval";
  ensureReady(): Promise<void>;
  ensureUsdcTrustline(): Promise<void>;
  invokeContract(params: {
    contractId: string;
    method: string;
    args: xdr.ScVal[];
  }): Promise<{ txHash: string }>;
  signXdr(unsignedXdr: string): Promise<string>;
  disconnect(): Promise<void>;
}

export async function connectSeedlessWallet(params?: {
  preferredProvider?: "cavos" | "passkey";
  cavos?: ConnectCavosOptions;
  passkey?: { appName?: string; userName?: string; keyId?: string };
}): Promise<SeedlessWalletSession> {
  const preferred = params?.preferredProvider ?? "cavos";

  if (preferred === "passkey") {
    return connectPasskeySession(params?.passkey);
  }

  try {
    const cavos = await connectCavosWallet(params?.cavos);
    return {
      provider: cavos.provider,
      address: cavos.address,
      addressType: "G",
      status: cavos.wallet.status,
      ensureReady: () => cavos.ensureReady(),
      ensureUsdcTrustline: () => cavos.ensureUsdcTrustline(),
      invokeContract: ({ contractId, method, args }) =>
        cavos.invokeContract({ contractId, method, args }),
      signXdr: (unsignedXdr) => cavos.signXdr(unsignedXdr),
      async disconnect() {
        // Cavos session cleanup handled by caller state
      },
    };
  } catch (cavosErr) {
    if (typeof window !== "undefined") {
      try {
        return await connectPasskeySession(params?.passkey);
      } catch (passkeyErr) {
        throw new Error(
          `Both Cavos (${(cavosErr as Error).message}) and Passkey fallback (${(passkeyErr as Error).message}) failed.`,
        );
      }
    }
    throw cavosErr;
  }
}

async function connectPasskeySession(opts?: {
  appName?: string;
  userName?: string;
  keyId?: string;
}): Promise<SeedlessWalletSession> {
  const passkey = await createOrConnectPasskeyWallet(opts);
  return {
    provider: "passkey",
    address: passkey.contractId,
    addressType: "C",
    status: "ready",
    async ensureReady() {
      // Passkey smart wallet is deployed upon creation
    },
    async ensureUsdcTrustline() {
      // Contract addresses (C...) hold SAC tokens without classic trustlines
    },
    invokeContract: ({ contractId, method, args }) =>
      passkey.signAndSubmitContractCall({ contractId, method, args }),
    async signXdr() {
      throw new Error(
        "PasskeyKit signs AssembledTransaction/Soroban auth entries rather than raw classic XDR envelopes.",
      );
    },
    async disconnect() {
      passkey.disconnect();
    },
  };
}
