import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  getConfig,
  isDryRun,
  hasLiveWebBuild,
  hasDeployedContracts,
  sortChromiumDirsDescending,
} from "./config";
import { buildNoteLink, parseNoteLink, validateNoteLink, type NoteLinkPayload } from "./helpers/note-link";
import { validateComplianceReceipt, assertNoSenderLeak, type ComplianceReceipt } from "./helpers/receipt";
import { startStaticServer } from "./helpers/static-server";
import { checkContractExists, fundTestnetAccount } from "./helpers/stellar-testnet";

async function runSelfCheck(): Promise<void> {
  const cfg = getConfig();
  assert.ok(cfg.rpcUrl.startsWith("https://"), "rpcUrl must default to https");
  assert.ok(cfg.horizonUrl.startsWith("https://"), "horizonUrl must default to https");
  assert.ok(cfg.friendbotUrl.startsWith("https://"), "friendbotUrl must default to https");
  assert.equal(typeof isDryRun(), "boolean");
  assert.equal(typeof hasLiveWebBuild(cfg), "boolean");
  assert.equal(typeof hasDeployedContracts(cfg), "boolean");

  assert.deepEqual(
    sortChromiumDirsDescending(["chromium-999", "chromium-1255", "chromium-1000"], "chromium-"),
    ["chromium-1255", "chromium-1000", "chromium-999"],
  );

  const payload: NoteLinkPayload = {
    version: 1,
    secret: "1".repeat(64),
    commitment: "2".repeat(64),
    leafIndex: 0,
    amountStroops: "10000000",
    totalClaims: 1,
    mode: "voucher",
    currency: "USD",
    localAmount: "1.00",
    escrowId: "",
    memo: "self-check",
  };
  assert.equal(validateNoteLink(payload).valid, true, "NoteLinkPayload should be valid");
  const link = buildNoteLink("https://veilcash.pro", payload);
  assert.ok(link.includes("#v=1&"), "buildNoteLink must emit canonical #v=1& fragment");
  const parsed = parseNoteLink(link);
  assert.deepEqual(parsed, payload);

  const trailingSlashLink = buildNoteLink("https://veilcash.pro/claim/", payload);
  assert.equal(new URL(trailingSlashLink).pathname, "/claim");
  assert.deepEqual(parseNoteLink(trailingSlashLink), payload);

  const receipt: ComplianceReceipt = {
    version: 1,
    noteCommitment: "01".repeat(32),
    nullifierHash: "02".repeat(32),
    viewingTag: "03".repeat(32),
    merkleRoot: "04".repeat(32),
    amountUsdc: "1.00",
    localCurrency: "EUR",
    localAmount: "0.93",
    mode: "voucher",
    recipient: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    depositTxHash: "a".repeat(64),
    claimTxHash: "b".repeat(64),
    escrowId: null,
    network: "testnet",
    contractId: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    issuedAt: "2026-12-20T00:00:00.000Z",
    proofVerified: true,
  };
  const rcptValidation = validateComplianceReceipt(receipt);
  assert.equal(rcptValidation.valid, true, rcptValidation.errors.join("; "));
  assertNoSenderLeak(receipt, "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");

  const nestedLeak = { ...receipt, metadata: { Secret: "deadbeef", nested: [{ SenderAddress: "GOTHER" }] } };
  assert.equal(validateComplianceReceipt(nestedLeak).valid, false);
  assert.throws(
    () =>
      assertNoSenderLeak(
        nestedLeak as unknown as ComplianceReceipt,
        "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      ),
    /Forbidden field/i,
  );

  const tmpEnvRoot = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-selfcheck-env-"));
  try {
    const webDir = path.join(tmpEnvRoot, "web");
    fs.mkdirSync(webDir, { recursive: true });
    fs.writeFileSync(
      path.join(webDir, ".env.production"),
      [
        "export NEXT_PUBLIC_VAULT_CONTRACT_ID='CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W' # prod comment",
        'NEXT_PUBLIC_ESCROW_CONTRACT_ID="CA2NWEPNC6BD5KELGJDVWWTXUE7ASDKTNQNL6DN3TGBVWFEWSVVGMUAF#keep" # another comment',
      ].join("\n"),
      "utf8",
    );
    const envCfg = getConfig({ VEILCASH_ROOT_DIR: tmpEnvRoot } as NodeJS.ProcessEnv);
    assert.equal(envCfg.vaultContractId, "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W");
    assert.equal(
      envCfg.escrowContractId,
      "CA2NWEPNC6BD5KELGJDVWWTXUE7ASDKTNQNL6DN3TGBVWFEWSVVGMUAF#keep",
    );
  } finally {
    fs.rmSync(tmpEnvRoot, { recursive: true, force: true });
  }

  // Verify local HTTP static server uses http://localhost:<port> for WebAuthn compatibility
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-selfcheck-"));
  let serverClose: (() => Promise<void>) | undefined;
  try {
    fs.writeFileSync(path.join(tmpDir, "index.html"), "<!doctype html><html><body>ok</body></html>", "utf8");
    const srv = await startStaticServer(tmpDir, 0);
    serverClose = srv.close;
    assert.match(srv.url, /^http:\/\/localhost:\d+$/);
    const res = await fetch(srv.url);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.ok(text.includes("ok"));
  } finally {
    if (serverClose) {
      await serverClose();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Verify checkContractExists handles RPC 404 / empty ledger entries and fundTestnetAccount fails fast on 400
  const mockServer = http.createServer((req, res) => {
    if (req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { entries: [], latestLedger: 123 } }));
      return;
    }
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: 400, detail: "bad public key" }));
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  try {
    const addr = mockServer.address();
    assert.ok(addr && typeof addr !== "string");
    const mockUrl = `http://127.0.0.1:${addr.port}`;

    const missingContract = await checkContractExists(
      "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      mockUrl,
    );
    assert.equal(missingContract.exists, false);
    assert.equal(missingContract.executableType, null);

    const t0 = Date.now();
    await assert.rejects(
      () => fundTestnetAccount("GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF", mockUrl),
      /Friendbot failed \(400\)/,
    );
    assert.ok(Date.now() - t0 < 1000, "Non-retryable 400 must fail immediately without backoff delays");
  } finally {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  }

  console.log("[self-check] config, note-link, receipt, stellar-testnet, and static-server contracts passed.");
}

runSelfCheck().catch((err) => {
  console.error("[self-check] FAILED:", err);
  process.exit(1);
});
