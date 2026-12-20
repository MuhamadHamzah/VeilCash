import { test, expect } from "@playwright/test";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import http from "node:http";
import { getConfig, hasDeployedContracts, isDryRun } from "../../src/config";
import {
  checkContractExists,
  checkRpcHealth,
  fundTestnetAccount,
  verifyNoSenderReceiverLink,
} from "../../src/helpers/stellar-testnet";

const UNDEPLOYED_CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const SENDER_G = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const RECEIVER_G = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

test.describe(
  "B10: Stellar Testnet Contract, Horizon & Unlinkability Boundaries",
  { tag: ["@tier2", "@f10"] },
  () => {
    test("[T2-F10] returns exists=false for nonexistent Testnet contract ID and throws on invalid StrKey", async () => {
      await expect(checkContractExists("NOT_A_CONTRACT")).rejects.toThrow(/Invalid Stellar contract ID/i);
      await expect(checkContractExists(SENDER_G)).rejects.toThrow(/Invalid Stellar contract ID/i);

      if (isDryRun()) {
        const mockRpc = http.createServer((_req, res) => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { entries: [], latestLedger: 42 } }));
        });
        await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
        try {
          const addr = mockRpc.address();
          if (!addr || typeof addr === "string") throw new Error("No mock address");
          const res = await checkContractExists(UNDEPLOYED_CONTRACT, `http://127.0.0.1:${addr.port}`);
          expect(res.exists).toBe(false);
          expect(res.executableType).toBeNull();
        } finally {
          await new Promise<void>((resolve) => mockRpc.close(() => resolve()));
        }
        return;
      }

      const cfg = getConfig();
      const res = await checkContractExists(UNDEPLOYED_CONTRACT, cfg.rpcUrl);
      expect(res.exists).toBe(false);
      expect(res.executableType).toBeNull();
    });

    test("[T2-F10] handles nonexistent tx hash Horizon 404 and rejects invalid inputs in unlinkability check", async () => {
      const cfg = getConfig();
      const fakeTx1 = "aa".repeat(32);
      const fakeTx2 = "bb".repeat(32);

      await expect(
        verifyNoSenderReceiverLink(cfg.horizonUrl, "short", fakeTx2, SENDER_G, RECEIVER_G),
      ).rejects.toThrow(/Invalid depositTxHash/i);
      await expect(
        verifyNoSenderReceiverLink(cfg.horizonUrl, fakeTx1, "zz".repeat(32), SENDER_G, RECEIVER_G),
      ).rejects.toThrow(/Invalid claimTxHash/i);
      await expect(
        verifyNoSenderReceiverLink(cfg.horizonUrl, fakeTx1, fakeTx1, SENDER_G, RECEIVER_G),
      ).rejects.toThrow(/distinct transactions/i);
      await expect(
        verifyNoSenderReceiverLink(cfg.horizonUrl, fakeTx1, fakeTx2, SENDER_G, SENDER_G),
      ).rejects.toThrow(/distinct addresses/i);
      await expect(
        verifyNoSenderReceiverLink(cfg.horizonUrl, fakeTx1, fakeTx2, "", RECEIVER_G),
      ).rejects.toThrow(/non-empty/i);

      if (isDryRun()) {
        const mockHorizon = http.createServer((_req, res) => {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: 404, title: "Resource Missing" }));
        });
        await new Promise<void>((resolve) => mockHorizon.listen(0, "127.0.0.1", resolve));
        try {
          const addr = mockHorizon.address();
          if (!addr || typeof addr === "string") throw new Error("No mock address");
          const res = await fetch(`http://127.0.0.1:${addr.port}/transactions/${"00".repeat(32)}`);
          expect(res.status).toBe(404);
        } finally {
          await new Promise<void>((resolve) => mockHorizon.close(() => resolve()));
        }
        return;
      }

      const res = await fetch(`${cfg.horizonUrl.replace(/\/+$/, "")}/transactions/${"00".repeat(32)}`);
      expect(res.status).toBe(404);
    });

    test("[T2-F10] fails fast on Friendbot 400 invalid key without retry backoff and handles alreadyFunded", async () => {
      await expect(fundTestnetAccount("INVALID_PUBLIC_KEY")).rejects.toThrow(/Invalid Stellar/i);

      const mockFriendbot = http.createServer((req, res) => {
        const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
        if (reqUrl.searchParams.get("addr") === SENDER_G) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: 400, detail: "createAccountAlreadyExist" }));
          return;
        }
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: 400, detail: "bad public key" }));
      });
      await new Promise<void>((resolve) => mockFriendbot.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockFriendbot.address();
        if (!addr || typeof addr === "string") throw new Error("No mock address");
        const mockUrl = `http://127.0.0.1:${addr.port}`;

        const existing = await fundTestnetAccount(SENDER_G, mockUrl);
        expect(existing).toEqual({
          funded: true,
          publicKey: SENDER_G,
          alreadyFunded: true,
          status: 400,
        });

        const fresh = Keypair.random().publicKey();
        const started = Date.now();
        await expect(fundTestnetAccount(fresh, mockUrl)).rejects.toThrow(/Friendbot failed \(400\)/);
        expect(Date.now() - started).toBeLessThan(1000);
      } finally {
        await new Promise<void>((resolve) => mockFriendbot.close(() => resolve()));
      }

      if (isDryRun()) {
        return;
      }

      const cfg = getConfig();
      expect(cfg.friendbotUrl).toContain("friendbot");
    });

    test("[T2-F10] verifies Soroban RPC health, Testnet USDC SAC contract, and deployed vault/escrow", async () => {
      const cfg = getConfig();
      expect(StrKey.isValidContract(cfg.usdcSacId)).toBe(true);

      if (isDryRun()) {
        const mockHealthRpc = http.createServer((_req, res) => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              result: {
                status: "healthy",
                latestLedger: 123456,
                oldestLedger: 100000,
                ledgerRetentionWindow: 23456,
              },
            }),
          );
        });
        await new Promise<void>((resolve) => mockHealthRpc.listen(0, "127.0.0.1", resolve));
        try {
          const addr = mockHealthRpc.address();
          if (!addr || typeof addr === "string") throw new Error("No mock address");
          const health = await checkRpcHealth(`http://127.0.0.1:${addr.port}`);
          expect(health.healthy).toBe(true);
          expect(health.latestLedger).toBe(123456);
        } finally {
          await new Promise<void>((resolve) => mockHealthRpc.close(() => resolve()));
        }

        expect(hasDeployedContracts({ ...cfg, vaultContractId: null, escrowContractId: null })).toBe(
          false,
        );
        expect(
          hasDeployedContracts({
            ...cfg,
            vaultContractId: SAMPLE_C,
            escrowContractId: UNDEPLOYED_CONTRACT,
          }),
        ).toBe(true);
        return;
      }

      const health = await checkRpcHealth(cfg.rpcUrl);
      expect(health.healthy).toBe(true);
      expect(health.latestLedger).toBeGreaterThan(0);

      const sac = await checkContractExists(cfg.usdcSacId, cfg.rpcUrl);
      expect(sac.exists).toBe(true);
      expect(sac.executableType).toBe("stellarAsset");

      expect(hasDeployedContracts(cfg)).toBe(true);
      const vault = await checkContractExists(cfg.vaultContractId!, cfg.rpcUrl);
      const escrow = await checkContractExists(cfg.escrowContractId!, cfg.rpcUrl);
      expect(vault.exists).toBe(true);
      expect(vault.executableType).toBe("wasm");
      expect(escrow.exists).toBe(true);
      expect(escrow.executableType).toBe("wasm");
    });

    test("[T2-F10] validates StellarExpert Testnet URL format and rejects sender-linked mock transactions", async () => {
      const txHash1 = "11".repeat(32);
      const txHash2 = "22".repeat(32);
      const contractUrl = `https://stellar.expert/explorer/testnet/contract/${SAMPLE_C}`;
      const txUrl = `https://stellar.expert/explorer/testnet/tx/${txHash1}`;

      expect(contractUrl).toMatch(/^https:\/\/stellar\.expert\/explorer\/testnet\/contract\/C[A-Z2-7]{55}$/);
      expect(txUrl).toMatch(/^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[0-9a-f]{64}$/);

      // Mock Horizon where claim transaction leaks SENDER_G in asset_balance_changes
      const mockHorizon = http.createServer((req, res) => {
        const reqPath = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
        res.writeHead(200, { "Content-Type": "application/json" });
        if (reqPath === `/transactions/${txHash1}` || reqPath === `/transactions/${txHash2}`) {
          res.end(
            JSON.stringify({
              id: reqPath.split("/").pop(),
              successful: true,
              ledger_attr: 100,
              source_account: SENDER_G,
            }),
          );
          return;
        }
        if (reqPath.includes("/operations")) {
          const isClaim = reqPath.includes(txHash2);
          res.end(
            JSON.stringify({
              _embedded: {
                records: isClaim
                  ? [
                      {
                        id: "2",
                        asset_balance_changes: [{ from: SENDER_G, to: RECEIVER_G, amount: "10.0" }],
                      },
                    ]
                  : [{ id: "1", type: "invoke_host_function" }],
              },
            }),
          );
          return;
        }
        res.end(JSON.stringify({ _embedded: { records: [] } }));
      });

      await new Promise<void>((resolve) => mockHorizon.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockHorizon.address();
        if (!addr || typeof addr === "string") throw new Error("No mock address");
        const mockUrl = `http://127.0.0.1:${addr.port}`;

        const res = await verifyNoSenderReceiverLink(mockUrl, txHash1, txHash2, SENDER_G, RECEIVER_G);
        expect(res.unlinked).toBe(false);
        expect(res.reasons.length).toBeGreaterThan(0);
      } finally {
        await new Promise<void>((resolve) => mockHorizon.close(() => resolve()));
      }
    });
  },
);
