import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { frToBytes32BE, toFr } from "../zk/field";
import type { NoteMode } from "../zk/note-link";
import type { SorobanGroth16Proof } from "../zk/prover";
import {
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  TESTNET_USDC_SAC_ID,
  VEILCASH_VAULT_CONTRACT_ID,
} from "./constants";
import { prepareContractCall, simulateReadOnly, submitAndPollTransaction } from "./rpc";

export interface VaultSigner {
  address: string;
  signXdr(unsignedXdr: string): Promise<string>;
}

export interface VaultDepositParams {
  from: string;
  commitment: bigint | Uint8Array;
  totalAmountStroops: bigint;
  totalClaims: number;
  mode: NoteMode;
  escrowTag: bigint | Uint8Array;
}

export interface VaultDepositResult {
  leafIndex: number;
  txHash: string;
}

export interface VaultClaimParams {
  proof: SorobanGroth16Proof;
  root: bigint | Uint8Array;
  nullifierHash: bigint | Uint8Array;
  recipient: string;
  amountPerClaimStroops: bigint;
  totalClaims: number;
  mode: NoteMode;
  escrowTag: bigint | Uint8Array;
}

export interface VaultClaimResult {
  txHash: string;
}

export interface NoteMetadata {
  amountPerClaim: bigint;
  totalClaims: number;
  mode: number;
  escrowTag: Uint8Array;
  leafIndex: number;
}

function toBytesN32ScVal(input: bigint | Uint8Array): xdr.ScVal {
  const bytes = input instanceof Uint8Array ? input : frToBytes32BE(toFr(input));
  if (bytes.length !== 32) {
    throw new RangeError(`Expected 32 bytes for BytesN<32>, got ${bytes.length}.`);
  }
  return xdr.ScVal.scvBytes(Buffer.from(bytes));
}

function toBytesArray(val: unknown): Uint8Array {
  if (val instanceof Uint8Array) return val;
  if (Buffer.isBuffer(val)) return new Uint8Array(val);
  if (Array.isArray(val)) return Uint8Array.from(val);
  throw new TypeError("Expected byte array from Soroban return value.");
}

export function buildProofScVal(proof: SorobanGroth16Proof): xdr.ScVal {
  if (proof.a.length !== 64 || proof.b.length !== 128 || proof.c.length !== 64) {
    throw new RangeError(
      `Invalid Soroban proof sizes: a=${proof.a.length}, b=${proof.b.length}, c=${proof.c.length}.`,
    );
  }
  // Alphabetical key order matches Soroban #[contracttype] struct Proof { a, b, c }
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("a"),
      val: xdr.ScVal.scvBytes(Buffer.from(proof.a)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("b"),
      val: xdr.ScVal.scvBytes(Buffer.from(proof.b)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("c"),
      val: xdr.ScVal.scvBytes(Buffer.from(proof.c)),
    }),
  ]);
}

export class VeilCashVaultClient {
  readonly contractId: string;
  readonly rpcUrl: string;
  readonly networkPassphrase: string;
  readonly tokenId: string;

  constructor(config?: {
    contractId?: string;
    rpcUrl?: string;
    networkPassphrase?: string;
    tokenId?: string;
  }) {
    this.contractId = config?.contractId ?? VEILCASH_VAULT_CONTRACT_ID;
    this.rpcUrl = config?.rpcUrl ?? STELLAR_TESTNET_RPC_URL;
    this.networkPassphrase = config?.networkPassphrase ?? STELLAR_TESTNET_NETWORK_PASSPHRASE;
    this.tokenId = config?.tokenId ?? TESTNET_USDC_SAC_ID;
  }

  private assertConfigured(): string {
    if (!this.contractId) {
      throw new Error(
        "NEXT_PUBLIC_VAULT_CONTRACT_ID is not configured. Deploy veilcash_vault before calling.",
      );
    }
    return this.contractId;
  }

  buildDepositArgs(params: VaultDepositParams): xdr.ScVal[] {
    return [
      Address.fromString(params.from).toScVal(),
      toBytesN32ScVal(params.commitment),
      nativeToScVal(params.totalAmountStroops, { type: "i128" }),
      nativeToScVal(params.totalClaims, { type: "u32" }),
      nativeToScVal(params.mode, { type: "u32" }),
      toBytesN32ScVal(params.escrowTag),
    ];
  }

  buildClaimArgs(params: VaultClaimParams): xdr.ScVal[] {
    return [
      buildProofScVal(params.proof),
      toBytesN32ScVal(params.root),
      toBytesN32ScVal(params.nullifierHash),
      Address.fromString(params.recipient).toScVal(),
      nativeToScVal(params.amountPerClaimStroops, { type: "i128" }),
      nativeToScVal(params.totalClaims, { type: "u32" }),
      nativeToScVal(params.mode, { type: "u32" }),
      toBytesN32ScVal(params.escrowTag),
    ];
  }

  async deposit(signer: VaultSigner, params: VaultDepositParams): Promise<VaultDepositResult> {
    const contractId = this.assertConfigured();
    const prepared = await prepareContractCall(
      signer.address,
      contractId,
      "deposit",
      this.buildDepositArgs(params),
      { rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase },
    );
    const signedXdr = await signer.signXdr(prepared.toXDR());
    const res = await submitAndPollTransaction(signedXdr, {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    if (res.status !== "SUCCESS") {
      throw new Error(res.errorMessage ?? `Vault deposit failed (${res.hash}).`);
    }
    const leafIndex = res.returnValue ? Number(scValToNative(res.returnValue)) : 0;
    return { leafIndex, txHash: res.hash };
  }

  async claim(signer: VaultSigner, params: VaultClaimParams): Promise<VaultClaimResult> {
    const contractId = this.assertConfigured();
    const prepared = await prepareContractCall(
      signer.address,
      contractId,
      "claim",
      this.buildClaimArgs(params),
      { rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase },
    );
    const signedXdr = await signer.signXdr(prepared.toXDR());
    const res = await submitAndPollTransaction(signedXdr, {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    if (res.status !== "SUCCESS") {
      throw new Error(res.errorMessage ?? `Vault claim failed (${res.hash}).`);
    }
    return { txHash: res.hash };
  }

  async getMerkleRoot(): Promise<Uint8Array> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(contractId, "get_merkle_root", [], {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    if (!ret) {
      throw new Error("get_merkle_root returned empty result from Soroban RPC.");
    }
    return toBytesArray(scValToNative(ret));
  }

  async getLeafCount(): Promise<number> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(contractId, "get_leaf_count", [], {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    if (!ret) {
      throw new Error("get_leaf_count returned empty result from Soroban RPC.");
    }
    return Number(scValToNative(ret));
  }

  async getLeaves(start: number, limit: number): Promise<Uint8Array[]> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(
      contractId,
      "get_leaves",
      [nativeToScVal(start, { type: "u32" }), nativeToScVal(limit, { type: "u32" })],
      { rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase },
    );
    if (!ret) {
      throw new Error("get_leaves returned empty result from Soroban RPC.");
    }
    const arr = (scValToNative(ret) as unknown[]) ?? [];
    return arr.map(toBytesArray);
  }

  async getAllLeaves(pageSize = 100): Promise<Uint8Array[]> {
    const total = await this.getLeafCount();
    const out: Uint8Array[] = [];
    for (let start = 0; start < total; start += pageSize) {
      const batch = await this.getLeaves(start, Math.min(pageSize, total - start));
      out.push(...batch);
    }
    return out;
  }

  async isNullifierUsed(nullifierHash: bigint | Uint8Array): Promise<boolean> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(
      contractId,
      "is_nullifier_used",
      [toBytesN32ScVal(nullifierHash)],
      { rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase },
    );
    if (!ret) {
      throw new Error("is_nullifier_used returned empty result from Soroban RPC.");
    }
    return Boolean(scValToNative(ret));
  }

  async isKnownRoot(root: bigint | Uint8Array): Promise<boolean> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(contractId, "is_known_root", [toBytesN32ScVal(root)], {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    if (!ret) {
      throw new Error("is_known_root returned empty result from Soroban RPC.");
    }
    return Boolean(scValToNative(ret));
  }

  async getToken(): Promise<string> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(contractId, "get_token", [], {
      rpcUrl: this.rpcUrl,
      networkPassphrase: this.networkPassphrase,
    });
    if (!ret) {
      throw new Error("get_token returned empty result from Soroban RPC.");
    }
    return String(scValToNative(ret));
  }

  async getNoteMetadata(commitment: bigint | Uint8Array): Promise<NoteMetadata | null> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(
      contractId,
      "get_note_metadata",
      [toBytesN32ScVal(commitment)],
      { rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase },
    );
    if (!ret || ret.switch().name === "scvVoid") return null;
    const raw = scValToNative(ret) as Record<string, unknown> | null | undefined;
    if (!raw || typeof raw !== "object") return null;
    const amountRaw = raw.amount_per_claim ?? raw.amountPerClaim;
    return {
      amountPerClaim: typeof amountRaw === "bigint" ? amountRaw : BigInt(String(amountRaw ?? 0)),
      totalClaims: Number(raw.total_claims ?? raw.totalClaims ?? 1),
      mode: Number(raw.mode ?? 0),
      escrowTag: toBytesArray(raw.escrow_tag ?? raw.escrowTag),
      leafIndex: Number(raw.leaf_index ?? raw.leafIndex ?? 0),
    };
  }

  async getOraclePrice(oracleAddress: string, symbol: string): Promise<bigint | null> {
    const contractId = this.assertConfigured();
    const ret = await simulateReadOnly(
      contractId,
      "get_oracle_price",
      [Address.fromString(oracleAddress).toScVal(), xdr.ScVal.scvSymbol(symbol)],
      { rpcUrl: this.rpcUrl, networkPassphrase: this.networkPassphrase },
    );
    if (!ret || ret.switch().name === "scvVoid") return null;
    const val = scValToNative(ret);
    if (val === null || val === undefined) return null;
    return typeof val === "bigint" ? val : BigInt(val);
  }
}
