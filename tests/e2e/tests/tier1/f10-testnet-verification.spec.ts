import { test, expect } from "@playwright/test";
import {
  Account,
  BASE_FEE,
  Contract,
  Networks,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  getConfig,
  hasDeployedContracts,
  isDryRun,
} from "../../src/config";
import { isValidBn254Hex } from "../../src/helpers/note-link";
import {
  checkContractExists,
  checkRpcHealth,
  verifyNoSenderReceiverLink,
} from "../../src/helpers/stellar-testnet";

const SAMPLE_SENDER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const SAMPLE_RECIPIENT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_VAULT_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SAMPLE_ESCROW_C = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";

function randomBn254Hex(): string {
  const buf = crypto.randomBytes(31);
  if (buf.every((b) => b === 0)) {
    buf[30] = 1;
  }
  return `00${buf.toString("hex")}`;
}

test.describe("F10: Stellar Testnet Contract & Unlinkability Verification", { tag: ["@tier1", "@f10"] }, () => {
  test("[T1-F10] verifies Stellar Testnet Soroban RPC health and ledger progression", async () => {
    const cfg = getConfig({} as NodeJS.ProcessEnv);
    expect(cfg.rpcUrl).toBe("https://soroban-testnet.stellar.org");
    expect(cfg.horizonUrl).toBe("https://horizon-testnet.stellar.org");

    if (isDryRun()) {
      const mockRpc = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => {
          body += c;
        });
        req.on("end", () => {
          const rpcReq = JSON.parse(body || "{}") as { id?: number };
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpcReq.id ?? 1,
              result: {
                status: "healthy",
                latestLedger: 1200000,
                oldestLedger: 1182720,
                ledgerRetentionWindow: 17280,
              },
            }),
          );
        });
      });
      await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockRpc.address();
        if (addr && typeof addr !== "string") {
          const health = await checkRpcHealth(`http://127.0.0.1:${addr.port}`);
          expect(health.healthy).toBe(true);
          expect(health.status).toBe("healthy");
          expect(health.latestLedger).toBeGreaterThan(health.oldestLedger);
        }
      } finally {
        await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
      }
      return;
    }

    const liveCfg = getConfig();
    const health = await checkRpcHealth(liveCfg.rpcUrl);
    expect(health.healthy).toBe(true);
    expect(health.status).toBe("healthy");
    expect(health.latestLedger).toBeGreaterThan(0);
    expect(health.oldestLedger).toBeLessThan(health.latestLedger);
  });

  test("[T1-F10] confirms deployed veilcash_vault and veilcash_escrow contracts exist as WASM on Testnet", async () => {
    if (isDryRun()) {
      const baseCfg = getConfig({} as NodeJS.ProcessEnv);
      expect(hasDeployedContracts({ ...baseCfg, vaultContractId: null, escrowContractId: null })).toBe(
        false,
      );
      expect(
        hasDeployedContracts({
          ...baseCfg,
          vaultContractId: SAMPLE_VAULT_C,
          escrowContractId: SAMPLE_ESCROW_C,
        }),
      ).toBe(true);
      expect(StrKey.isValidContract(SAMPLE_VAULT_C)).toBe(true);
      expect(StrKey.isValidContract(SAMPLE_ESCROW_C)).toBe(true);
      return;
    }

    const cfg = getConfig();
    expect(
      hasDeployedContracts(cfg),
      "Live F10 requires deployed vaultContractId and escrowContractId",
    ).toBe(true);

    const vaultCheck = await checkContractExists(cfg.vaultContractId!, cfg.rpcUrl);
    expect(vaultCheck.exists).toBe(true);
    expect(vaultCheck.executableType).toBe("wasm");
    expect(vaultCheck.wasmHash).toMatch(/^[0-9a-f]{64}$/i);

    const escrowCheck = await checkContractExists(cfg.escrowContractId!, cfg.rpcUrl);
    expect(escrowCheck.exists).toBe(true);
    expect(escrowCheck.executableType).toBe("wasm");
    expect(escrowCheck.wasmHash).toMatch(/^[0-9a-f]{64}$/i);
  });

  test("[T1-F10] confirms Testnet USDC SAC contract exists on Soroban RPC", async () => {
    const cfg = getConfig();
    expect(StrKey.isValidContract(cfg.usdcSacId)).toBe(true);

    if (isDryRun()) {
      const mockRpc = http.createServer((req, res) => {
        let body = "";
        req.on("data", (c) => {
          body += c;
        });
        req.on("end", () => {
          const rpcReq = JSON.parse(body || "{}") as { id?: number };
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpcReq.id ?? 1,
              result: { entries: [], latestLedger: 1200000 },
            }),
          );
        });
      });
      await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockRpc.address();
        if (addr && typeof addr !== "string") {
          const res = await checkContractExists(cfg.usdcSacId, `http://127.0.0.1:${addr.port}`);
          expect(res.contractId).toBe(cfg.usdcSacId);
          expect(res.exists).toBe(false);
        }
      } finally {
        await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
      }
      return;
    }

    const sacCheck = await checkContractExists(cfg.usdcSacId, cfg.rpcUrl);
    expect(sacCheck.exists).toBe(true);
    expect(sacCheck.executableType).toBe("stellarAsset");
  });

  test("[T1-F10] queries veilcash_vault Merkle root, leaf count, and nullifier state via Soroban RPC", async () => {
    if (isDryRun()) {
      const unusedNullifier = randomBn254Hex();
      expect(isValidBn254Hex(unusedNullifier)).toBe(true);
      expect(Buffer.from(unusedNullifier, "hex").length).toBe(32);
      return;
    }

    const cfg = getConfig();
    expect(hasDeployedContracts(cfg), "Live F10 vault query requires deployed vaultContractId").toBe(
      true,
    );
    const server = new rpc.Server(cfg.rpcUrl);
    const vault = new Contract(cfg.vaultContractId!);

    const simulateRead = async (op: xdr.Operation): Promise<unknown> => {
      const tx = new TransactionBuilder(new Account(SAMPLE_RECIPIENT, "0"), {
        fee: BASE_FEE,
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(op)
        .setTimeout(30)
        .build();
      const sim = await server.simulateTransaction(tx);
      expect(rpc.Api.isSimulationSuccess(sim)).toBe(true);
      if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
        throw new Error("Vault simulation did not return a result");
      }
      return scValToNative(sim.result.retval);
    };

    const leafCount = await simulateRead(vault.call("get_leaf_count"));
    expect(typeof leafCount).toBe("number");
    expect(leafCount as number).toBeGreaterThanOrEqual(0);

    const root = await simulateRead(vault.call("get_merkle_root"));
    expect(Buffer.isBuffer(root) || root instanceof Uint8Array).toBe(true);
    expect((root as Uint8Array).length).toBe(32);

    const unusedNullifier = Buffer.from(randomBn254Hex(), "hex");
    const used = await simulateRead(
      vault.call("is_nullifier_used", xdr.ScVal.scvBytes(unusedNullifier)),
    );
    expect(used).toBe(false);
  });

  test("[T1-F10] verifies real deposit and claim transactions on Horizon with zero sender-receiver link", async () => {
    if (isDryRun()) {
      await expect(
        verifyNoSenderReceiverLink(
          "https://horizon-testnet.stellar.org",
          "aa".repeat(32),
          "aa".repeat(32),
          SAMPLE_SENDER,
          SAMPLE_RECIPIENT,
        ),
      ).rejects.toThrow(/distinct transactions/i);

      await expect(
        verifyNoSenderReceiverLink(
          "https://horizon-testnet.stellar.org",
          "aa".repeat(32),
          "bb".repeat(32),
          SAMPLE_SENDER,
          SAMPLE_SENDER,
        ),
      ).rejects.toThrow(/distinct addresses/i);

      const mockHorizon = http.createServer((req, res) => {
        const url = req.url ?? "";
        res.writeHead(200, { "Content-Type": "application/json" });
        if (url.includes("/operations")) {
          const isDeposit = url.includes("aa".repeat(32));
          res.end(
            JSON.stringify({
              _embedded: {
                records: [
                  {
                    id: isDeposit ? "1" : "2",
                    source_account: isDeposit ? SAMPLE_SENDER : SAMPLE_RECIPIENT,
                    asset_balance_changes: [
                      {
                        from: isDeposit ? SAMPLE_SENDER : SAMPLE_VAULT_C,
                        to: isDeposit ? SAMPLE_VAULT_C : SAMPLE_RECIPIENT,
                      },
                    ],
                  },
                ],
              },
            }),
          );
          return;
        }
        if (url.includes("/effects")) {
          res.end(JSON.stringify({ _embedded: { records: [] } }));
          return;
        }
        const isDeposit = url.includes("aa".repeat(32));
        res.end(
          JSON.stringify({
            successful: true,
            ledger: isDeposit ? 1001 : 1005,
            source_account: isDeposit ? SAMPLE_SENDER : SAMPLE_RECIPIENT,
          }),
        );
      });

      await new Promise<void>((resolve) => mockHorizon.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockHorizon.address();
        if (addr && typeof addr !== "string") {
          const res = await verifyNoSenderReceiverLink(
            `http://127.0.0.1:${addr.port}`,
            "aa".repeat(32),
            "bb".repeat(32),
            SAMPLE_SENDER,
            SAMPLE_RECIPIENT,
          );
          expect(res.unlinked).toBe(true);
          expect(res.reasons).toEqual([]);
          expect(res.depositLedger).toBe(1001);
          expect(res.claimLedger).toBe(1005);
        }
      } finally {
        await new Promise<void>((resolve) => mockHorizon.close(() => resolve()));
      }
      return;
    }

    const cfg = getConfig();
    expect(hasDeployedContracts(cfg), "Live F10 requires deployed contracts").toBe(true);

    const deploymentsPath = path.join(cfg.rootDir, "scripts", "deployments.json");
    expect(fs.existsSync(deploymentsPath), `Missing ${deploymentsPath} with demo Testnet txs`).toBe(
      true,
    );
    const deployments = JSON.parse(fs.readFileSync(deploymentsPath, "utf8")) as {
      demo?: {
        depositTxHash?: string;
        claimTxHash?: string;
        sender?: string;
        receiver?: string;
      };
      depositTxHash?: string;
      claimTxHash?: string;
      sender?: string;
      receiver?: string;
    };

    const depositTxHash = deployments.demo?.depositTxHash ?? deployments.depositTxHash ?? "";
    const claimTxHash = deployments.demo?.claimTxHash ?? deployments.claimTxHash ?? "";
    const sender = deployments.demo?.sender ?? deployments.sender ?? "";
    const receiver = deployments.demo?.receiver ?? deployments.receiver ?? "";

    expect(depositTxHash).toMatch(/^[0-9a-f]{64}$/i);
    expect(claimTxHash).toMatch(/^[0-9a-f]{64}$/i);

    const unlinkRes = await verifyNoSenderReceiverLink(
      cfg.horizonUrl,
      depositTxHash,
      claimTxHash,
      sender,
      receiver,
    );
    expect(unlinkRes.unlinked, `Unlinkability failed: ${unlinkRes.reasons.join("; ")}`).toBe(true);
    expect(`https://stellar.expert/explorer/testnet/tx/${depositTxHash}`).toMatch(
      /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/i,
    );
  });
});
