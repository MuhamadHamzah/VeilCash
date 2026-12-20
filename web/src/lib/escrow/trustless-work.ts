import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  TESTNET_USDC_SAC_ID,
  TRUSTLESS_WORK_API_KEY,
  TRUSTLESS_WORK_DEV_API_URL,
  VEILCASH_ESCROW_CONTRACT_ID,
} from "../stellar/constants";
import { prepareContractCall, simulateReadOnly, submitAndPollTransaction } from "../stellar/rpc";
import type { VaultSigner } from "../stellar/vault";
import { frToBytes32BE, sha256_248 } from "../zk/field";

export type EscrowMode = "trustless-work-api" | "soroban-direct";

export interface InitializeEscrowParams {
  escrowId: string;
  creator: string;
  approver: string;
  recipient: string;
  token?: string;
  amountStroops: bigint;
  milestoneTitle: string;
  description?: string;
}

export interface EscrowRecord {
  escrowId: string;
  mode: EscrowMode;
  contractId: string;
  txHash?: string;
  creator?: string;
  approver?: string;
  recipient?: string;
  amountStroops?: bigint;
  milestoneTitle?: string;
  status?: string;
  approved?: boolean;
  released?: boolean;
}

export function computeEscrowTag(escrowId?: string): bigint {
  const trimmed = (escrowId ?? "").trim();
  if (!trimmed) return 0n;
  return sha256_248(trimmed);
}

export function deriveEscrowIdBytes32(escrowId: string): Uint8Array {
  const trimmed = escrowId.trim();
  if (!trimmed) {
    throw new RangeError("escrowId cannot be empty.");
  }
  return frToBytes32BE(sha256_248(trimmed));
}

export function buildInitializeEscrowArgs(params: InitializeEscrowParams): xdr.ScVal[] {
  return [
    xdr.ScVal.scvBytes(Buffer.from(deriveEscrowIdBytes32(params.escrowId))),
    Address.fromString(params.creator).toScVal(),
    Address.fromString(params.approver).toScVal(),
    Address.fromString(params.recipient).toScVal(),
    Address.fromString(params.token ?? TESTNET_USDC_SAC_ID).toScVal(),
    nativeToScVal(params.amountStroops, { type: "i128" }),
    nativeToScVal(params.milestoneTitle, { type: "string" }),
  ];
}

export function buildFundEscrowArgs(escrowId: string, from: string): xdr.ScVal[] {
  return [
    xdr.ScVal.scvBytes(Buffer.from(deriveEscrowIdBytes32(escrowId))),
    Address.fromString(from).toScVal(),
  ];
}

export function buildChangeMilestoneStatusArgs(
  escrowId: string,
  serviceProvider: string,
  status: string,
): xdr.ScVal[] {
  return [
    xdr.ScVal.scvBytes(Buffer.from(deriveEscrowIdBytes32(escrowId))),
    Address.fromString(serviceProvider).toScVal(),
    nativeToScVal(status, { type: "string" }),
  ];
}

export function buildApproveMilestoneArgs(escrowId: string, approver: string): xdr.ScVal[] {
  return [
    xdr.ScVal.scvBytes(Buffer.from(deriveEscrowIdBytes32(escrowId))),
    Address.fromString(approver).toScVal(),
  ];
}

export function buildReleaseFundsArgs(escrowId: string, caller: string): xdr.ScVal[] {
  return [
    xdr.ScVal.scvBytes(Buffer.from(deriveEscrowIdBytes32(escrowId))),
    Address.fromString(caller).toScVal(),
  ];
}

export class VeilCashEscrowClient {
  readonly apiKey: string;
  readonly apiBaseUrl: string;
  readonly contractId: string;
  readonly rpcUrl: string;
  readonly networkPassphrase: string;

  constructor(config?: {
    apiKey?: string;
    apiBaseUrl?: string;
    contractId?: string;
    rpcUrl?: string;
    networkPassphrase?: string;
  }) {
    this.apiKey = (config?.apiKey ?? TRUSTLESS_WORK_API_KEY ?? "").trim();
    this.apiBaseUrl = config?.apiBaseUrl ?? TRUSTLESS_WORK_DEV_API_URL;
    this.contractId = config?.contractId ?? VEILCASH_ESCROW_CONTRACT_ID;
    this.rpcUrl = config?.rpcUrl ?? STELLAR_TESTNET_RPC_URL;
    this.networkPassphrase = config?.networkPassphrase ?? STELLAR_TESTNET_NETWORK_PASSPHRASE;
  }

  getMode(): EscrowMode {
    return this.apiKey ? "trustless-work-api" : "soroban-direct";
  }

  private assertDirectContractConfigured(): string {
    if (!this.contractId) {
      throw new Error(
        "NEXT_PUBLIC_ESCROW_CONTRACT_ID is not configured and NEXT_PUBLIC_TW_API_KEY is unset.",
      );
    }
    return this.contractId;
  }

  private async postTrustlessWork<T>(path: string, body: unknown): Promise<T> {
    const resp = await fetch(`${this.apiBaseUrl.replace(/\/+$/, "")}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new Error(`Trustless Work API ${path} failed (${resp.status}): ${text}`);
    }
    return (await resp.json()) as T;
  }

  private async executeTrustlessWorkTx(
    signer: VaultSigner,
    path: string,
    payload: unknown,
  ): Promise<{ txHash: string; contractId?: string }> {
    const init = await this.postTrustlessWork<{
      status?: string;
      unsignedTransaction?: string;
      contractId?: string;
      message?: string;
    }>(path, payload);

    if (!init.unsignedTransaction) {
      throw new Error(init.message ?? `Trustless Work API ${path} returned no unsignedTransaction.`);
    }

    const signedXdr = await signer.signXdr(init.unsignedTransaction);
    const send = await this.postTrustlessWork<{
      status?: string;
      txHash?: string;
      hash?: string;
      message?: string;
    }>("/helper/send-transaction", { signedXdr });

    const txHash = send.txHash ?? send.hash ?? "";
    if (!txHash) {
      throw new Error(send.message ?? "Trustless Work /helper/send-transaction returned no txHash.");
    }
    return { txHash, contractId: init.contractId };
  }

  private async invokeDirect(
    signer: VaultSigner,
    method: string,
    args: xdr.ScVal[],
  ): Promise<string> {
    const contractId = this.assertDirectContractConfigured();
    const prepared = await prepareContractCall(signer.address, contractId, method, args, {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    const signedXdr = await signer.signXdr(prepared.toXDR());
    const res = await submitAndPollTransaction(signedXdr, {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    if (res.status !== "SUCCESS") {
      throw new Error(res.errorMessage ?? `veilcash_escrow.${method} failed (${res.hash}).`);
    }
    return res.hash;
  }

  async initializeEscrow(
    signer: VaultSigner,
    params: InitializeEscrowParams,
  ): Promise<EscrowRecord> {
    if (this.getMode() === "trustless-work-api") {
      const amountUsdc = Number(params.amountStroops) / 1e7;
      const res = await this.executeTrustlessWorkTx(signer, "/deployer/single-release", {
        signer: signer.address,
        engagementId: params.escrowId,
        title: params.milestoneTitle,
        description: params.description ?? params.milestoneTitle,
        roles: {
          approver: params.approver,
          serviceProvider: params.recipient,
          platformAddress: params.creator,
          releaseSigner: params.approver,
          disputeResolver: params.approver,
          receiver: params.recipient,
        },
        amount: amountUsdc,
        platformFee: 0,
        milestones: [{ description: params.milestoneTitle }],
        trustline: {
          address: params.token ?? TESTNET_USDC_SAC_ID,
          symbol: "USDC",
        },
      });
      return {
        escrowId: params.escrowId,
        mode: "trustless-work-api",
        contractId: res.contractId ?? params.escrowId,
        txHash: res.txHash,
        creator: params.creator,
        approver: params.approver,
        recipient: params.recipient,
        amountStroops: params.amountStroops,
        milestoneTitle: params.milestoneTitle,
        status: "initialized",
      };
    }

    const txHash = await this.invokeDirect(
      signer,
      "initialize_escrow",
      buildInitializeEscrowArgs(params),
    );
    return {
      escrowId: params.escrowId,
      mode: "soroban-direct",
      contractId: this.contractId,
      txHash,
      creator: params.creator,
      approver: params.approver,
      recipient: params.recipient,
      amountStroops: params.amountStroops,
      milestoneTitle: params.milestoneTitle,
      status: "initialized",
    };
  }

  async fundEscrow(
    signer: VaultSigner,
    escrowId: string,
    amountStroops?: bigint,
  ): Promise<{ txHash: string }> {
    if (this.getMode() === "trustless-work-api") {
      const res = await this.executeTrustlessWorkTx(signer, "/escrow/single-release/fund-escrow", {
        contractId: escrowId,
        signer: signer.address,
        amount: amountStroops ? Number(amountStroops) / 1e7 : undefined,
      });
      return { txHash: res.txHash };
    }
    const txHash = await this.invokeDirect(
      signer,
      "fund_escrow",
      buildFundEscrowArgs(escrowId, signer.address),
    );
    return { txHash };
  }

  async changeMilestoneStatus(
    signer: VaultSigner,
    escrowId: string,
    status: string,
  ): Promise<{ txHash: string }> {
    if (this.getMode() === "trustless-work-api") {
      const res = await this.executeTrustlessWorkTx(
        signer,
        "/escrow/single-release/change-milestone-status",
        {
          contractId: escrowId,
          milestoneIndex: "0",
          newStatus: status,
          serviceProvider: signer.address,
        },
      );
      return { txHash: res.txHash };
    }
    const txHash = await this.invokeDirect(
      signer,
      "change_milestone_status",
      buildChangeMilestoneStatusArgs(escrowId, signer.address, status),
    );
    return { txHash };
  }

  async approveMilestone(signer: VaultSigner, escrowId: string): Promise<{ txHash: string }> {
    if (this.getMode() === "trustless-work-api") {
      const res = await this.executeTrustlessWorkTx(
        signer,
        "/escrow/single-release/approve-milestone",
        {
          contractId: escrowId,
          milestoneIndex: "0",
          newFlag: true,
          approver: signer.address,
        },
      );
      return { txHash: res.txHash };
    }
    const txHash = await this.invokeDirect(
      signer,
      "approve_milestone",
      buildApproveMilestoneArgs(escrowId, signer.address),
    );
    return { txHash };
  }

  async releaseFunds(signer: VaultSigner, escrowId: string): Promise<{ txHash: string }> {
    if (this.getMode() === "trustless-work-api") {
      const res = await this.executeTrustlessWorkTx(
        signer,
        "/escrow/single-release/release-funds",
        {
          contractId: escrowId,
          releaseSigner: signer.address,
        },
      );
      return { txHash: res.txHash };
    }
    const txHash = await this.invokeDirect(
      signer,
      "release_funds",
      buildReleaseFundsArgs(escrowId, signer.address),
    );
    return { txHash };
  }

  async getEscrow(escrowId: string): Promise<Record<string, unknown> | null> {
    if (this.getMode() === "trustless-work-api") {
      const url = `${this.apiBaseUrl.replace(/\/+$/, "")}/helper/get-escrow-by-contract-ids?contractIds=${encodeURIComponent(escrowId)}`;
      const resp = await fetch(url, {
        headers: { "x-api-key": this.apiKey },
      });
      if (!resp.ok) return null;
      return (await resp.json()) as Record<string, unknown>;
    }

    const contractId = this.assertDirectContractConfigured();
    const ret = await simulateReadOnly(
      contractId,
      "get_escrow",
      [xdr.ScVal.scvBytes(Buffer.from(deriveEscrowIdBytes32(escrowId)))],
      { rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase },
    );
    if (!ret || ret.switch().name === "scvVoid") return null;
    return scValToNative(ret) as Record<string, unknown>;
  }
}
