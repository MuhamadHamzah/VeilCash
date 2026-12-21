import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { buildPoseidon } from "circomlibjs";
import * as snarkjs from "snarkjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const CARGO_TARGET_DIR = process.env.CARGO_TARGET_DIR?.trim()
  ? path.resolve(process.env.CARGO_TARGET_DIR.trim())
  : path.join(REPO_ROOT, "contracts", "target");

const VAULT_WASM_PATH = process.env.VAULT_WASM_PATH?.trim()
  ? path.resolve(process.env.VAULT_WASM_PATH.trim())
  : path.join(CARGO_TARGET_DIR, "wasm32v1-none", "release", "veilcash_vault.wasm");
const ESCROW_WASM_PATH = process.env.ESCROW_WASM_PATH?.trim()
  ? path.resolve(process.env.ESCROW_WASM_PATH.trim())
  : path.join(CARGO_TARGET_DIR, "wasm32v1-none", "release", "veilcash_escrow.wasm");
const VK_SOROBAN_PATH = path.join(REPO_ROOT, "circuits", "build", "vk_soroban.json");
const CIRCUIT_WASM_PATH = path.join(
  REPO_ROOT,
  "circuits",
  "build",
  "veilcash_note_js",
  "veilcash_note.wasm",
);
const CIRCUIT_ZKEY_PATH = path.join(REPO_ROOT, "circuits", "build", "veilcash_note_final.zkey");
const CIRCUIT_VK_PATH = path.join(REPO_ROOT, "circuits", "build", "verification_key.json");
const DEPLOYMENTS_PATH = path.join(__dirname, "deployments.json");

const NETWORK_PASSPHRASE = "Test SDF Network ; September 2015";
const RPC_URL = "https://soroban-testnet.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const EXPLORER_BASE = "https://stellar.expert/explorer/testnet";

const USDC_CODE = "USDC";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const REFLECTOR_FOREX = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const ZERO_READER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

const BN254_FR_MODULUS =
  0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
const BN254_FQ_MODULUS =
  0x30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47n;
const MERKLE_DEPTH = 16;

const server = new rpc.Server(RPC_URL);
const horizon = new Horizon.Server(HORIZON_URL);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function bigIntToBytes32BE(val) {
  const hex = BigInt(val).toString(16).padStart(64, "0");
  return Buffer.from(hex, "hex");
}

function bytesToBigInt(bytes) {
  return BigInt("0x" + Buffer.from(bytes).toString("hex"));
}

function sha256_248(str) {
  const digest = createHash("sha256").update(str, "utf8").digest();
  digest[0] = 0x00;
  return {
    bytes: digest,
    value: bytesToBigInt(digest),
  };
}

function g1PointToSorobanBytes(pt) {
  const x = BigInt(pt[0]);
  const y = BigInt(pt[1]);
  if (x >= BN254_FQ_MODULUS || y >= BN254_FQ_MODULUS) {
    throw new RangeError("G1 coordinate >= BN254 Fq");
  }
  return Buffer.concat([bigIntToBytes32BE(x), bigIntToBytes32BE(y)]);
}

function g2PointToSorobanBytes(pt) {
  const x0 = BigInt(pt[0][0]);
  const x1 = BigInt(pt[0][1]);
  const y0 = BigInt(pt[1][0]);
  const y1 = BigInt(pt[1][1]);
  for (const c of [x0, x1, y0, y1]) {
    if (c >= BN254_FQ_MODULUS) throw new RangeError("G2 coordinate >= BN254 Fq");
  }
  return Buffer.concat([
    bigIntToBytes32BE(x1),
    bigIntToBytes32BE(x0),
    bigIntToBytes32BE(y1),
    bigIntToBytes32BE(y0),
  ]);
}

function buildVkScVal(vk) {
  // Keys MUST be sorted alphabetically: alpha, beta, delta, gamma, ic
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("alpha"),
      val: xdr.ScVal.scvBytes(Buffer.from(vk.alpha, "hex")),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("beta"),
      val: xdr.ScVal.scvBytes(Buffer.from(vk.beta, "hex")),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("delta"),
      val: xdr.ScVal.scvBytes(Buffer.from(vk.delta, "hex")),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("gamma"),
      val: xdr.ScVal.scvBytes(Buffer.from(vk.gamma, "hex")),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("ic"),
      val: xdr.ScVal.scvVec(vk.ic.map((h) => xdr.ScVal.scvBytes(Buffer.from(h, "hex")))),
    }),
  ]);
}

function buildProofScVal(aBytes, bBytes, cBytes) {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("a"),
      val: xdr.ScVal.scvBytes(aBytes),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("b"),
      val: xdr.ScVal.scvBytes(bBytes),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("c"),
      val: xdr.ScVal.scvBytes(cBytes),
    }),
  ]);
}

async function fundFriendbot(publicKey, label) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const resp = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
    if (resp.ok) {
      console.log(`[friendbot] Funded ${label}: ${publicKey}`);
      return;
    }
    const text = await resp.text().catch(() => "");
    console.warn(`[friendbot] Attempt ${attempt} failed for ${label}: ${resp.status} ${text}`);
    await sleep(2000 * attempt);
  }
  throw new Error(`Failed to fund ${label} (${publicKey}) via Friendbot`);
}

async function establishUsdcTrustline(keypair, label) {
  const account = await horizon.loadAccount(keypair.publicKey());
  const usdc = new Asset(USDC_CODE, USDC_ISSUER);
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .setTimeout(60)
    .build();
  tx.sign(keypair);
  const res = await horizon.submitTransaction(tx);
  console.log(`[trustline] ${label} USDC trustline tx=${res.hash}`);
  return res.hash;
}

async function acquireUsdc(keypair, destAmountStr, label) {
  const usdc = new Asset(USDC_CODE, USDC_ISSUER);
  const pathUrl =
    `${HORIZON_URL}/paths/strict-receive?` +
    `destination_asset_type=credit_alphanum4&destination_asset_code=${USDC_CODE}` +
    `&destination_asset_issuer=${USDC_ISSUER}&destination_amount=${destAmountStr}&source_assets=native`;
  const pathResp = await fetch(pathUrl);
  const pathJson = await pathResp.json();
  const records = pathJson?._embedded?.records ?? [];
  if (records.length === 0) {
    throw new Error("No Horizon strict-receive path found from XLM to Testnet USDC");
  }
  const best = records[0];
  const sendMax = (Number(best.source_amount) * 1.15).toFixed(7);
  const pathAssets = (best.path ?? []).map((p) =>
    p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer),
  );

  const account = await horizon.loadAccount(keypair.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax,
        destination: keypair.publicKey(),
        destAsset: usdc,
        destAmount: destAmountStr,
        path: pathAssets,
      }),
    )
    .setTimeout(60)
    .build();
  tx.sign(keypair);
  const res = await horizon.submitTransaction(tx);
  console.log(`[usdc] Acquired ${destAmountStr} USDC for ${label} (sendMax=${sendMax} XLM) tx=${res.hash}`);
  return res.hash;
}

async function getUsdcBalance(publicKey) {
  const acc = await horizon.loadAccount(publicKey);
  const bal = acc.balances.find(
    (b) => b.asset_type === "credit_alphanum4" && b.asset_code === USDC_CODE && b.asset_issuer === USDC_ISSUER,
  );
  return bal ? bal.balance : "0.0000000";
}

async function submitAndPollSoroban(preparedTx, signerKeypair, label) {
  preparedTx.sign(signerKeypair);
  const sendResp = await server.sendTransaction(preparedTx);
  if (sendResp.status === "ERROR") {
    throw new Error(`Soroban sendTransaction failed (${label}): ${JSON.stringify(sendResp.errorResult ?? sendResp)}`);
  }
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const txResp = await server.getTransaction(sendResp.hash);
    if (txResp.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      console.log(`[soroban] ${label} SUCCESS tx=${sendResp.hash}`);
      return { hash: sendResp.hash, returnValue: txResp.returnValue, ledger: txResp.ledger };
    }
    if (txResp.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Soroban tx FAILED (${label}) tx=${sendResp.hash}`);
    }
    await sleep(1500);
  }
  throw new Error(`Timed out waiting for Soroban tx ${sendResp.hash} (${label})`);
}

async function uploadAndDeployContract(deployer, wasmPath, constructorArgs, label) {
  const wasmBytes = readFileSync(wasmPath);

  // 1. Upload WASM
  let acc = await server.getAccount(deployer.publicKey());
  const uploadTx = new TransactionBuilder(acc, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.uploadContractWasm({ wasm: wasmBytes }))
    .setTimeout(60)
    .build();
  const preparedUpload = await server.prepareTransaction(uploadTx);
  const uploadRes = await submitAndPollSoroban(preparedUpload, deployer, `${label} upload WASM`);
  const wasmHash = Buffer.from(scValToNative(uploadRes.returnValue));

  // 2. Deploy contract with constructor args
  acc = await server.getAccount(deployer.publicKey());
  const deployTx = new TransactionBuilder(acc, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.createCustomContract({
        wasmHash,
        address: Address.fromString(deployer.publicKey()),
        salt: randomBytes(32),
        constructorArgs,
      }),
    )
    .setTimeout(60)
    .build();
  const preparedDeploy = await server.prepareTransaction(deployTx);
  const deployRes = await submitAndPollSoroban(preparedDeploy, deployer, `${label} create contract`);
  const contractId = Address.fromScVal(deployRes.returnValue).toString();
  console.log(`[deploy] ${label} contractId=${contractId}`);
  return {
    contractId,
    wasmHashHex: wasmHash.toString("hex"),
    uploadTxHash: uploadRes.hash,
    deployTxHash: deployRes.hash,
  };
}

async function invokeContract(signer, contractId, method, args, label) {
  const acc = await server.getAccount(signer.publicKey());
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(acc, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  return submitAndPollSoroban(prepared, signer, label ?? `${method}`);
}

async function simulateReadOnly(contractId, method, args = []) {
  const source = new Account(ZERO_READER, "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed for ${contractId}.${method}: ${sim.error}`);
  }
  return sim.result?.retval;
}

async function buildPoseidonMerkleTreeFromLeaves(poseidon, leaves) {
  const hash2 = (a, b) => poseidon.F.toObject(poseidon([a, b]));
  const zeros = [0n];
  for (let i = 0; i < MERKLE_DEPTH; i++) {
    zeros.push(hash2(zeros[i], zeros[i]));
  }
  const layers = [leaves.slice()];
  for (let level = 0; level < MERKLE_DEPTH; level++) {
    const prev = layers[level];
    const next = [];
    for (let i = 0; i < prev.length; i += 2) {
      const left = prev[i];
      const right = i + 1 < prev.length ? prev[i + 1] : zeros[level];
      next.push(hash2(left, right));
    }
    layers.push(next);
  }
  const root = layers[MERKLE_DEPTH].length > 0 ? layers[MERKLE_DEPTH][0] : zeros[MERKLE_DEPTH];
  return {
    root,
    getProof(leafIndex) {
      const pathElements = [];
      const pathIndices = [];
      let idx = leafIndex;
      for (let level = 0; level < MERKLE_DEPTH; level++) {
        const isRight = idx & 1;
        const siblingIdx = isRight ? idx - 1 : idx + 1;
        const layer = layers[level];
        const sibling = siblingIdx < layer.length ? layer[siblingIdx] : zeros[level];
        pathIndices.push(isRight);
        pathElements.push(sibling);
        idx >>= 1;
      }
      return { pathElements, pathIndices, root };
    },
  };
}

async function main() {
  for (const p of [VAULT_WASM_PATH, ESCROW_WASM_PATH, VK_SOROBAN_PATH, CIRCUIT_WASM_PATH, CIRCUIT_ZKEY_PATH]) {
    if (!existsSync(p)) {
      throw new Error(`Missing required artifact: ${p}`);
    }
  }

  const vkSoroban = JSON.parse(readFileSync(VK_SOROBAN_PATH, "utf8"));
  const circuitVk = JSON.parse(readFileSync(CIRCUIT_VK_PATH, "utf8"));
  const poseidon = await buildPoseidon("bn128");
  const hashN = (arr) => poseidon.F.toObject(poseidon(arr));

  // 1. Provision completely separate Testnet accounts
  const admin = Keypair.random();
  const sender = Keypair.random();
  const recipient = Keypair.random();
  const escrowApprover = Keypair.random();
  const escrowProvider = Keypair.random();

  await fundFriendbot(admin.publicKey(), "admin");
  await fundFriendbot(sender.publicKey(), "sender");
  await fundFriendbot(recipient.publicKey(), "recipient");
  await fundFriendbot(escrowApprover.publicKey(), "escrowApprover");
  await fundFriendbot(escrowProvider.publicKey(), "escrowProvider");

  // 2. Establish USDC trustlines & acquire real Testnet USDC on sender
  const senderTrustTx = await establishUsdcTrustline(sender, "sender");
  const recipientTrustTx = await establishUsdcTrustline(recipient, "recipient");
  const providerTrustTx = await establishUsdcTrustline(escrowProvider, "escrowProvider");
  const acquireUsdcTx = await acquireUsdc(sender, "15.0000000", "sender");

  // 3. Deploy veilcash_vault and veilcash_escrow
  const vaultDeploy = await uploadAndDeployContract(
    admin,
    VAULT_WASM_PATH,
    [
      Address.fromString(admin.publicKey()).toScVal(),
      Address.fromString(USDC_SAC).toScVal(),
      buildVkScVal(vkSoroban),
    ],
    "veilcash_vault",
  );

  const escrowDeploy = await uploadAndDeployContract(
    admin,
    ESCROW_WASM_PATH,
    [],
    "veilcash_escrow",
  );

  // 4. Execute real deposit from sender (1.0000000 USDC 1-on-1 voucher)
  const secret = bytesToBigInt(randomBytes(31));
  if (secret === 0n || secret >= BN254_FR_MODULUS) throw new Error("Unexpected secret range");
  const amountPerClaim = 10_000_000n; // 1.0000000 USDC
  const totalClaims = 1n;
  const modeTag = 0n;
  const escrowTag = 0n;

  const commitment = hashN([secret, amountPerClaim, totalClaims, modeTag, escrowTag]);
  const commitmentBytes = bigIntToBytes32BE(commitment);
  const zeroBytes = Buffer.alloc(32, 0);

  const recipientBalanceBefore = await getUsdcBalance(recipient.publicKey());

  const depositRes = await invokeContract(
    sender,
    vaultDeploy.contractId,
    "deposit",
    [
      Address.fromString(sender.publicKey()).toScVal(),
      xdr.ScVal.scvBytes(commitmentBytes),
      nativeToScVal(amountPerClaim, { type: "i128" }),
      nativeToScVal(1, { type: "u32" }),
      nativeToScVal(0, { type: "u32" }),
      xdr.ScVal.scvBytes(zeroBytes),
    ],
    "veilcash_vault.deposit",
  );
  const leafIndex = Number(scValToNative(depositRes.returnValue));

  // 5. Read on-chain leaves & root, build Groth16 proof bound to unrelated recipient
  const onChainRootBytes = Buffer.from(
    scValToNative(await simulateReadOnly(vaultDeploy.contractId, "get_merkle_root")),
  );
  const onChainRoot = bytesToBigInt(onChainRootBytes);
  const onChainLeavesRaw = scValToNative(
    await simulateReadOnly(vaultDeploy.contractId, "get_leaves", [
      nativeToScVal(0, { type: "u32" }),
      nativeToScVal(100, { type: "u32" }),
    ]),
  );
  const leaves = onChainLeavesRaw.map((item) => bytesToBigInt(item));
  const tree = await buildPoseidonMerkleTreeFromLeaves(poseidon, leaves);
  if (tree.root !== onChainRoot) {
    throw new Error(`Root mismatch! local=${tree.root.toString(16)} onChain=${onChainRoot.toString(16)}`);
  }

  const { pathElements, pathIndices } = tree.getProof(leafIndex);
  const recipientSha = sha256_248(recipient.publicKey());
  const nullifierHash = hashN([secret, 0n]);
  const nullifierBytes = bigIntToBytes32BE(nullifierHash);

  const circuitInput = {
    root: onChainRoot.toString(),
    nullifierHash: nullifierHash.toString(),
    recipientHash: recipientSha.value.toString(),
    amountPerClaim: amountPerClaim.toString(),
    totalClaims: totalClaims.toString(),
    modeTag: modeTag.toString(),
    escrowTag: escrowTag.toString(),
    secret: secret.toString(),
    claimIndex: "0",
    pathElements: pathElements.map((x) => x.toString()),
    pathIndices: pathIndices.map((x) => x.toString()),
  };

  console.log("[zk] Generating Groth16 proof for Testnet claim...");
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    circuitInput,
    CIRCUIT_WASM_PATH,
    CIRCUIT_ZKEY_PATH,
  );
  const localOk = await snarkjs.groth16.verify(circuitVk, publicSignals, proof);
  if (!localOk) throw new Error("Local snarkjs verification failed!");

  const proofScVal = buildProofScVal(
    g1PointToSorobanBytes(proof.pi_a),
    g2PointToSorobanBytes(proof.pi_b),
    g1PointToSorobanBytes(proof.pi_c),
  );

  // 6. Execute ZK claim from unrelated recipient account
  const claimRes = await invokeContract(
    recipient,
    vaultDeploy.contractId,
    "claim",
    [
      proofScVal,
      xdr.ScVal.scvBytes(onChainRootBytes),
      xdr.ScVal.scvBytes(nullifierBytes),
      Address.fromString(recipient.publicKey()).toScVal(),
      nativeToScVal(amountPerClaim, { type: "i128" }),
      nativeToScVal(1, { type: "u32" }),
      nativeToScVal(0, { type: "u32" }),
      xdr.ScVal.scvBytes(zeroBytes),
    ],
    "veilcash_vault.claim",
  );

  const nullifierUsed = Boolean(
    scValToNative(
      await simulateReadOnly(vaultDeploy.contractId, "is_nullifier_used", [
        xdr.ScVal.scvBytes(nullifierBytes),
      ]),
    ),
  );
  const recipientBalanceAfter = await getUsdcBalance(recipient.publicKey());
  if (!nullifierUsed || Number(recipientBalanceAfter) - Number(recipientBalanceBefore) !== 1) {
    throw new Error(
      `Claim verification failed! nullifierUsed=${nullifierUsed} before=${recipientBalanceBefore} after=${recipientBalanceAfter}`,
    );
  }
  console.log(
    `[zk] Verified live Testnet ZK claim! recipient USDC: ${recipientBalanceBefore} -> ${recipientBalanceAfter}`,
  );

  // 7. Check Reflector SEP-40 Oracle on Testnet
  const eurRet = await simulateReadOnly(vaultDeploy.contractId, "get_oracle_price", [
    Address.fromString(REFLECTOR_FOREX).toScVal(),
    xdr.ScVal.scvSymbol("EUR"),
  ]);
  const tryRet = await simulateReadOnly(vaultDeploy.contractId, "get_oracle_price", [
    Address.fromString(REFLECTOR_FOREX).toScVal(),
    xdr.ScVal.scvSymbol("TRY"),
  ]);
  const eurPrice = eurRet && eurRet.switch().name !== "scvVoid" ? String(scValToNative(eurRet)) : null;
  const tryPrice = tryRet && tryRet.switch().name !== "scvVoid" ? String(scValToNative(tryRet)) : null;
  console.log(`[reflector] Testnet EUR=${eurPrice}, TRY=${tryPrice}`);

  // 8. Execute live veilcash_escrow Testnet lifecycle
  const escrowIdLabel = `veilcash-m2-escrow-${Date.now()}`;
  const escrowIdBytes = sha256_248(escrowIdLabel).bytes;
  const escrowAmount = 2_000_000n; // 0.2000000 USDC

  const initRes = await invokeContract(
    sender,
    escrowDeploy.contractId,
    "initialize_escrow",
    [
      xdr.ScVal.scvBytes(escrowIdBytes),
      Address.fromString(sender.publicKey()).toScVal(),
      Address.fromString(escrowApprover.publicKey()).toScVal(),
      Address.fromString(escrowProvider.publicKey()).toScVal(),
      Address.fromString(USDC_SAC).toScVal(),
      nativeToScVal(escrowAmount, { type: "i128" }),
      nativeToScVal("M2 Testnet Milestone Verification", { type: "string" }),
    ],
    "veilcash_escrow.initialize_escrow",
  );

  const fundRes = await invokeContract(
    sender,
    escrowDeploy.contractId,
    "fund_escrow",
    [xdr.ScVal.scvBytes(escrowIdBytes), Address.fromString(sender.publicKey()).toScVal()],
    "veilcash_escrow.fund_escrow",
  );

  const statusRes = await invokeContract(
    escrowProvider,
    escrowDeploy.contractId,
    "change_milestone_status",
    [
      xdr.ScVal.scvBytes(escrowIdBytes),
      Address.fromString(escrowProvider.publicKey()).toScVal(),
      nativeToScVal("delivered", { type: "string" }),
    ],
    "veilcash_escrow.change_milestone_status",
  );

  const approveRes = await invokeContract(
    escrowApprover,
    escrowDeploy.contractId,
    "approve_milestone",
    [
      xdr.ScVal.scvBytes(escrowIdBytes),
      Address.fromString(escrowApprover.publicKey()).toScVal(),
    ],
    "veilcash_escrow.approve_milestone",
  );

  const releaseRes = await invokeContract(
    escrowApprover,
    escrowDeploy.contractId,
    "release_funds",
    [
      xdr.ScVal.scvBytes(escrowIdBytes),
      Address.fromString(escrowApprover.publicKey()).toScVal(),
    ],
    "veilcash_escrow.release_funds",
  );

  const escrowState = scValToNative(
    await simulateReadOnly(escrowDeploy.contractId, "get_escrow", [
      xdr.ScVal.scvBytes(escrowIdBytes),
    ]),
  );
  const providerBalanceAfter = await getUsdcBalance(escrowProvider.publicKey());

  const deployments = {
    network: "testnet",
    networkPassphrase: NETWORK_PASSPHRASE,
    rpcUrl: RPC_URL,
    horizonUrl: HORIZON_URL,
    usdcSac: USDC_SAC,
    usdcAsset: `${USDC_CODE}:${USDC_ISSUER}`,
    reflectorForexOracle: REFLECTOR_FOREX,
    deployedAt: new Date().toISOString(),
    contracts: {
      veilcash_vault: {
        contractId: vaultDeploy.contractId,
        wasmHash: vaultDeploy.wasmHashHex,
        uploadTxHash: vaultDeploy.uploadTxHash,
        deployTxHash: vaultDeploy.deployTxHash,
        explorerUrl: `${EXPLORER_BASE}/contract/${vaultDeploy.contractId}`,
      },
      veilcash_escrow: {
        contractId: escrowDeploy.contractId,
        wasmHash: escrowDeploy.wasmHashHex,
        uploadTxHash: escrowDeploy.uploadTxHash,
        deployTxHash: escrowDeploy.deployTxHash,
        explorerUrl: `${EXPLORER_BASE}/contract/${escrowDeploy.contractId}`,
      },
    },
    accounts: {
      adminPublicKey: admin.publicKey(),
      senderPublicKey: sender.publicKey(),
      recipientPublicKey: recipient.publicKey(),
      escrowApproverPublicKey: escrowApprover.publicKey(),
      escrowProviderPublicKey: escrowProvider.publicKey(),
    },
    funding: {
      senderTrustlineTxHash: senderTrustTx,
      recipientTrustlineTxHash: recipientTrustTx,
      providerTrustlineTxHash: providerTrustTx,
      senderAcquireUsdcTxHash: acquireUsdcTx,
    },
    vaultVerification: {
      leafIndex,
      commitmentHex: commitmentBytes.toString("hex"),
      merkleRootHex: onChainRootBytes.toString("hex"),
      nullifierHashHex: nullifierBytes.toString("hex"),
      amountStroops: amountPerClaim.toString(),
      nullifierUsedOnChain: nullifierUsed,
      recipientUsdcBefore: recipientBalanceBefore,
      recipientUsdcAfter: recipientBalanceAfter,
      depositTxHash: depositRes.hash,
      depositExplorerUrl: `${EXPLORER_BASE}/tx/${depositRes.hash}`,
      claimTxHash: claimRes.hash,
      claimExplorerUrl: `${EXPLORER_BASE}/tx/${claimRes.hash}`,
    },
    oracleVerification: {
      oracleContract: REFLECTOR_FOREX,
      eurPrice,
      tryPrice,
    },
    escrowVerification: {
      escrowIdLabel,
      escrowIdHex: escrowIdBytes.toString("hex"),
      amountStroops: escrowAmount.toString(),
      providerUsdcAfter: providerBalanceAfter,
      finalState: {
        funded: Boolean(escrowState?.funded),
        approved: Boolean(escrowState?.approved),
        released: Boolean(escrowState?.released),
        status: String(escrowState?.status ?? ""),
      },
      initializeTxHash: initRes.hash,
      initializeExplorerUrl: `${EXPLORER_BASE}/tx/${initRes.hash}`,
      fundTxHash: fundRes.hash,
      fundExplorerUrl: `${EXPLORER_BASE}/tx/${fundRes.hash}`,
      statusTxHash: statusRes.hash,
      statusExplorerUrl: `${EXPLORER_BASE}/tx/${statusRes.hash}`,
      approveTxHash: approveRes.hash,
      approveExplorerUrl: `${EXPLORER_BASE}/tx/${approveRes.hash}`,
      releaseTxHash: releaseRes.hash,
      releaseExplorerUrl: `${EXPLORER_BASE}/tx/${releaseRes.hash}`,
    },
    demo: {
      depositTxHash: depositRes.hash,
      claimTxHash: claimRes.hash,
      sender: sender.publicKey(),
      receiver: recipient.publicKey(),
    },
  };

  writeFileSync(DEPLOYMENTS_PATH, JSON.stringify(deployments, null, 2) + "\n", "utf8");
  console.log(`[done] Wrote ${DEPLOYMENTS_PATH}`);
  process.exit(0);
}

main().catch((err) => {
  console.error("[error]", err);
  process.exit(1);
});
