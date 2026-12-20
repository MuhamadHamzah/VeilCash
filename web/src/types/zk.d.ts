declare module "circomlibjs" {
  export interface PoseidonFiniteField {
    toObject(val: Uint8Array | bigint | number | string): bigint;
    fromObject(val: bigint | number | string): Uint8Array;
    e(val: bigint | number | string): Uint8Array;
  }

  export interface PoseidonHasher {
    (inputs: Array<bigint | number | string | Uint8Array>, initState?: bigint, nOut?: number): Uint8Array;
    F: PoseidonFiniteField;
  }

  export type PoseidonCurve = "bn128" | "bls12381";

  export function buildPoseidon(curveName: PoseidonCurve): Promise<PoseidonHasher>;
}

declare module "snarkjs" {
  export interface Groth16Proof {
    pi_a: [string, string, string];
    pi_b: [[string, string], [string, string], [string, string]];
    pi_c: [string, string, string];
    protocol: "groth16" | string;
    curve: "bn128" | string;
  }

  export interface Groth16VerificationKey {
    protocol: "groth16" | string;
    curve: "bn128" | string;
    nPublic: number;
    vk_alpha_1: [string, string, string];
    vk_beta_2: [[string, string], [string, string], [string, string]];
    vk_gamma_2: [[string, string], [string, string], [string, string]];
    vk_delta_2: [[string, string], [string, string], [string, string]];
    vk_alphabeta_12?: unknown;
    IC: Array<[string, string, string]>;
  }

  export type CircuitSignals = Record<string, string | number | bigint | Array<string | number | bigint>>;

  export const groth16: {
    fullProve(
      input: CircuitSignals,
      wasmFile: string | Uint8Array,
      zkeyFile: string | Uint8Array,
      logger?: unknown,
    ): Promise<{
      proof: Groth16Proof;
      publicSignals: string[];
    }>;
    verify(
      vKey: Groth16VerificationKey | Record<string, unknown>,
      publicSignals: Array<string | bigint | number>,
      proof: Groth16Proof,
      logger?: unknown,
    ): Promise<boolean>;
  };
}
