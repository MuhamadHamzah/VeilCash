import http from "node:http";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { accountExistsOnSoroban, fundWithFriendbot } from "../friendbot";
import { createSorobanServer } from "../rpc";

function buildAccountLedgerEntryXdr(publicKey: string): string {
  const kp = Keypair.fromPublicKey(publicKey);
  const accountEntry = new xdr.AccountEntry({
    accountId: kp.xdrAccountId(),
    balance: xdr.Int64.fromString("10000000000"),
    seqNum: xdr.Int64.fromString("1"),
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: "",
    thresholds: Buffer.from([1, 0, 0, 0]),
    signers: [],
    ext: new xdr.AccountEntryExt(0),
  });
  return xdr.LedgerEntryData.account(accountEntry).toXDR("base64");
}

async function withMockRpcAndFriendbot(
  fundedKeys: Set<string>,
  fn: (ctx: {
    rpcUrl: string;
    friendbotUrl: string;
    getRpcRequests: () => string[];
    getFriendbotCalls: () => string[];
  }) => Promise<void>,
): Promise<void> {
  const rpcRequests: string[] = [];
  const friendbotCalls: string[] = [];

  const rpcServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const bodyRaw = Buffer.concat(chunks).toString("utf8");
      const body = JSON.parse(bodyRaw) as {
        id: number;
        method: string;
        params?: { keys?: string[] };
      };
      rpcRequests.push(body.method);

      const entries: Array<{ key: string; xdr: string; lastModifiedLedgerSeq: number }> = [];
      if (body.method === "getLedgerEntries" && body.params?.keys?.[0]) {
        const reqKeyB64 = body.params.keys[0];
        const decodedKey = xdr.LedgerKey.fromXDR(reqKeyB64, "base64");
        const accId = decodedKey.account().accountId();
        const pk = Keypair.fromPublicKey(
          Keypair.fromPublicKey(
            "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
          ).publicKey(),
        );
        void pk;
        // Match against any funded key's ledger key
        for (const fundedPk of fundedKeys) {
          const fundedKey = xdr.LedgerKey.account(
            new xdr.LedgerKeyAccount({
              accountId: Keypair.fromPublicKey(fundedPk).xdrPublicKey(),
            }),
          );
          if (
            Buffer.compare(fundedKey.toXDR(), xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: accId })).toXDR()) === 0
          ) {
            entries.push({
              key: reqKeyB64,
              xdr: buildAccountLedgerEntryXdr(fundedPk),
              lastModifiedLedgerSeq: 1234,
            });
          }
        }
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: body.id ?? 1,
          result: {
            entries,
            latestLedger: 1234,
          },
        }),
      );
    });
  });

  const friendbotServer = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1");
    const addr = u.searchParams.get("addr") ?? "";
    friendbotCalls.push(addr);
    if (addr) {
      fundedKeys.add(addr);
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ successful: true, hash: "00".repeat(32) }));
  });

  await new Promise<void>((resolve) => rpcServer.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => friendbotServer.listen(0, "127.0.0.1", resolve));

  try {
    const rpcAddr = rpcServer.address();
    const fbAddr = friendbotServer.address();
    if (!rpcAddr || typeof rpcAddr === "string" || !fbAddr || typeof fbAddr === "string") {
      throw new Error("Mock server failed to bind");
    }
    await fn({
      rpcUrl: `http://127.0.0.1:${rpcAddr.port}`,
      friendbotUrl: `http://127.0.0.1:${fbAddr.port}`,
      getRpcRequests: () => rpcRequests,
      getFriendbotCalls: () => friendbotCalls,
    });
  } finally {
    await new Promise<void>((resolve) => rpcServer.close(() => resolve()));
    await new Promise<void>((resolve) => friendbotServer.close(() => resolve()));
  }
}

describe("stellar/friendbot", () => {
  it("enables allowHttp only for local loopback URLs in createSorobanServer", () => {
    expect(() => createSorobanServer("http://127.0.0.1:8000")).not.toThrow();
    expect(() => createSorobanServer("http://localhost:8000/soroban/rpc")).not.toThrow();
    expect(() => createSorobanServer("http://soroban-testnet.stellar.org")).toThrow(
      /allowHttp/i,
    );
  });

  it("checks account existence via HTTP 200 Soroban getLedgerEntries without Horizon 404s", async () => {
    const freshKey = Keypair.random().publicKey();
    const fundedKey = Keypair.random().publicKey();
    const fundedSet = new Set<string>([fundedKey]);

    await withMockRpcAndFriendbot(fundedSet, async ({ rpcUrl, friendbotUrl, getRpcRequests, getFriendbotCalls }) => {
      expect(await accountExistsOnSoroban("INVALID_KEY", rpcUrl)).toBe(false);
      expect(await accountExistsOnSoroban(freshKey, rpcUrl)).toBe(false);
      expect(await accountExistsOnSoroban(fundedKey, rpcUrl)).toBe(true);
      expect(getRpcRequests()).toEqual(["getLedgerEntries", "getLedgerEntries"]);

      // Fresh key should be funded once via Friendbot
      const firstFund = await fundWithFriendbot(freshKey, friendbotUrl, rpcUrl);
      expect(firstFund).toEqual({
        publicKey: freshKey,
        funded: true,
        alreadyFunded: false,
      });
      expect(getFriendbotCalls()).toEqual([freshKey]);

      // Subsequent call sees the account on Soroban and skips Friendbot
      const secondFund = await fundWithFriendbot(freshKey, friendbotUrl, rpcUrl);
      expect(secondFund).toEqual({
        publicKey: freshKey,
        funded: true,
        alreadyFunded: true,
      });
      expect(getFriendbotCalls()).toEqual([freshKey]);
    });
  });

  it("treats createAccountAlreadyExist 400 from Friendbot as alreadyFunded and throws on 500", async () => {
    const key1 = Keypair.random().publicKey();
    const key2 = Keypair.random().publicKey();
    const emptyFundedSet = new Set<string>();

    await withMockRpcAndFriendbot(emptyFundedSet, async ({ rpcUrl }) => {
      const fbErrorServer = http.createServer((req, res) => {
        const u = new URL(req.url ?? "/", "http://127.0.0.1");
        const addr = u.searchParams.get("addr");
        if (addr === key1) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ extras: { result_codes: { operations: ["createAccountAlreadyExist"] } } }));
          return;
        }
        res.writeHead(500, { "Content-Type": "text/plain" });
        res.end("Friendbot down");
      });
      await new Promise<void>((resolve) => fbErrorServer.listen(0, "127.0.0.1", resolve));
      try {
        const addr = fbErrorServer.address();
        if (!addr || typeof addr === "string") throw new Error("No port");
        const fbUrl = `http://127.0.0.1:${addr.port}`;

        const alreadyRes = await fundWithFriendbot(key1, fbUrl, rpcUrl);
        expect(alreadyRes).toEqual({
          publicKey: key1,
          funded: true,
          alreadyFunded: true,
        });

        await expect(fundWithFriendbot(key2, fbUrl, rpcUrl)).rejects.toThrow(
          /Friendbot funding failed.*500/,
        );
      } finally {
        await new Promise<void>((resolve) => fbErrorServer.close(() => resolve()));
      }
    });
  });
});
