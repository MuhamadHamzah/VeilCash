import {
  Account,
  BASE_FEE,
  Contract,
  Horizon,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import {
  STELLAR_TESTNET_HORIZON_URL,
  STELLAR_TESTNET_NETWORK_PASSPHRASE,
  STELLAR_TESTNET_RPC_URL,
  ZERO_BALANCE_READER_ACCOUNT,
} from "./constants";

export interface ReadOnlyCallOptions {
  rpcUrl?: string;
  networkPassphrase?: string;
  sourceAccount?: string;
}

export interface SubmitTxOptions {
  rpcUrl?: string;
  networkPassphrase?: string;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export interface SubmittedTxResult {
  hash: string;
  status: "SUCCESS" | "FAILED";
  returnValue?: xdr.ScVal;
  ledger?: number;
  errorMessage?: string;
}

export function createSorobanServer(rpcUrl = STELLAR_TESTNET_RPC_URL): rpc.Server {
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(rpcUrl)) {
    return new rpc.Server(rpcUrl, { allowHttp: true });
  }
  return new rpc.Server(rpcUrl);
}

export function createHorizonServer(horizonUrl = STELLAR_TESTNET_HORIZON_URL): Horizon.Server {
  return new Horizon.Server(horizonUrl);
}

export async function simulateReadOnly(
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
  options: ReadOnlyCallOptions = {},
): Promise<xdr.ScVal | undefined> {
  if (!contractId) {
    throw new Error(`Cannot call ${method}: Soroban contract ID is not configured.`);
  }
  const server = createSorobanServer(options.rpcUrl ?? STELLAR_TESTNET_RPC_URL);
  const passphrase = options.networkPassphrase ?? STELLAR_TESTNET_NETWORK_PASSPHRASE;
  const source = new Account(options.sourceAccount ?? ZERO_BALANCE_READER_ACCOUNT, "0");
  const contract = new Contract(contractId);

  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Soroban simulation failed for ${contractId}.${method}: ${sim.error}`);
  }
  return sim.result?.retval;
}

export async function prepareContractCall(
  sourcePublicKey: string,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  options: ReadOnlyCallOptions = {},
) {
  if (!contractId) {
    throw new Error(`Cannot prepare ${method}: Soroban contract ID is not configured.`);
  }
  const server = createSorobanServer(options.rpcUrl ?? STELLAR_TESTNET_RPC_URL);
  const passphrase = options.networkPassphrase ?? STELLAR_TESTNET_NETWORK_PASSPHRASE;
  const account = await server.getAccount(sourcePublicKey);
  const contract = new Contract(contractId);

  const built = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: passphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  return server.prepareTransaction(built);
}

export async function submitAndPollTransaction(
  signedXdr: string,
  options: SubmitTxOptions = {},
): Promise<SubmittedTxResult> {
  const rpcUrl = options.rpcUrl ?? STELLAR_TESTNET_RPC_URL;
  const passphrase = options.networkPassphrase ?? STELLAR_TESTNET_NETWORK_PASSPHRASE;
  const timeoutMs = options.timeoutMs ?? 45_000;
  const pollIntervalMs = options.pollIntervalMs ?? 1_500;

  const server = createSorobanServer(rpcUrl);
  const tx = TransactionBuilder.fromXDR(signedXdr, passphrase);
  const sendResp = await server.sendTransaction(tx);

  if (sendResp.status === "ERROR") {
    throw new Error(
      `Soroban sendTransaction rejected (${sendResp.hash}): ${JSON.stringify(sendResp.errorResult ?? sendResp)}`,
    );
  }

  return pollTransaction(sendResp.hash, { rpcUrl, timeoutMs, pollIntervalMs });
}

export async function pollTransaction(
  txHash: string,
  options: Pick<SubmitTxOptions, "rpcUrl" | "timeoutMs" | "pollIntervalMs"> = {},
): Promise<SubmittedTxResult> {
  const server = createSorobanServer(options.rpcUrl ?? STELLAR_TESTNET_RPC_URL);
  const timeoutMs = options.timeoutMs ?? 45_000;
  const pollIntervalMs = options.pollIntervalMs ?? 1_500;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const resp = await server.getTransaction(txHash);
    if (resp.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return {
        hash: txHash,
        status: "SUCCESS",
        returnValue: resp.returnValue,
        ledger: resp.ledger,
      };
    }
    if (resp.status === rpc.Api.GetTransactionStatus.FAILED) {
      return {
        hash: txHash,
        status: "FAILED",
        ledger: resp.ledger,
        errorMessage: "Soroban transaction failed on-chain.",
      };
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Timed out waiting for Soroban transaction ${txHash}.`);
}
