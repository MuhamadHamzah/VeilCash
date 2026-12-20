import { test, expect } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  getConfig,
  hasDeployedContracts,
  hasLiveWebBuild,
  isDryRun,
  sortChromiumDirsDescending,
} from "../src/config";
import {
  attachErrorSentinels,
  enableVirtualAuthenticator,
  gotoRoute,
} from "../src/helpers/browser";
import {
  BN254_FR_MODULUS,
  buildNoteLink,
  parseNoteLink,
  validateNoteLink,
  type NoteLinkPayload,
} from "../src/helpers/note-link";
import {
  assertNoSenderLeak,
  validateComplianceReceipt,
  type ComplianceReceipt,
} from "../src/helpers/receipt";
import { startStaticServer } from "../src/helpers/static-server";
import { checkContractExists, fundTestnetAccount } from "../src/helpers/stellar-testnet";

const SAMPLE_SENDER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const SAMPLE_RECIPIENT_G = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_RECIPIENT_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const SAMPLE_CONTRACT_2 = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";

test.describe("VeilCash E2E-M1 Infrastructure Smoke @smoke", () => {
  test("[SMOKE-CFG-01] @smoke resolves Testnet defaults and isDryRun flags", () => {
    const cfg = getConfig({} as NodeJS.ProcessEnv);
    expect(cfg.rootDir).toBe("C:\\DATA\\VeilCash");
    expect(cfg.rpcUrl).toBe("https://soroban-testnet.stellar.org");
    expect(cfg.horizonUrl).toBe("https://horizon-testnet.stellar.org");
    expect(cfg.friendbotUrl).toBe("https://friendbot.stellar.org");
    expect(cfg.usdcSacId).toBe(SAMPLE_RECIPIENT_C);
    expect(cfg.reflectorForexContractId).toBe(SAMPLE_CONTRACT_2);
    expect(cfg.dryRun).toBe(false);

    expect(isDryRun({ VEILCASH_DRY_RUN: "1" } as NodeJS.ProcessEnv)).toBe(true);
    expect(isDryRun({ VEILCASH_DRY_RUN: "true" } as NodeJS.ProcessEnv)).toBe(true);
    expect(isDryRun({ VEILCASH_DRY_RUN: "0" } as NodeJS.ProcessEnv)).toBe(false);
    expect(isDryRun({} as NodeJS.ProcessEnv)).toBe(false);
  });

  test("[SMOKE-CFG-02] @smoke auto-discovers deployments.json, .env.local, and respects env overrides", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-cfg-"));
    try {
      const scriptsDir = path.join(tmpRoot, "scripts");
      const webDir = path.join(tmpRoot, "web");
      const webOutDir = path.join(webDir, "out");
      fs.mkdirSync(scriptsDir, { recursive: true });
      fs.mkdirSync(webOutDir, { recursive: true });

      fs.writeFileSync(
        path.join(scriptsDir, "deployments.json"),
        JSON.stringify({
          contracts: {
            veilcash_vault: SAMPLE_RECIPIENT_C,
          },
        }),
        "utf8",
      );
      fs.writeFileSync(
        path.join(webDir, ".env.local"),
        `NEXT_PUBLIC_ESCROW_CONTRACT_ID="${SAMPLE_CONTRACT_2}"\n`,
        "utf8",
      );

      const cfgWithoutHtml = getConfig({ VEILCASH_ROOT_DIR: tmpRoot } as NodeJS.ProcessEnv);
      expect(cfgWithoutHtml.vaultContractId).toBe(SAMPLE_RECIPIENT_C);
      expect(cfgWithoutHtml.escrowContractId).toBe(SAMPLE_CONTRACT_2);
      expect(hasDeployedContracts(cfgWithoutHtml)).toBe(true);
      expect(hasLiveWebBuild(cfgWithoutHtml)).toBe(false);

      fs.writeFileSync(path.join(webOutDir, "index.html"), "<html></html>", "utf8");
      expect(hasLiveWebBuild(cfgWithoutHtml)).toBe(true);

      const overridden = getConfig({
        VEILCASH_ROOT_DIR: tmpRoot,
        VEILCASH_VAULT_CONTRACT_ID: SAMPLE_CONTRACT_2,
      } as NodeJS.ProcessEnv);
      expect(overridden.vaultContractId).toBe(SAMPLE_CONTRACT_2);

      // Quote-aware .env parsing with inline comments & # inside quotes, plus .env.local > .env.production > .env precedence
      const tmpEnvRoot = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-dotenv-"));
      try {
        const envWebDir = path.join(tmpEnvRoot, "web");
        fs.mkdirSync(envWebDir, { recursive: true });
        fs.writeFileSync(
          path.join(envWebDir, ".env.production"),
          [
            `export NEXT_PUBLIC_VAULT_CONTRACT_ID='${SAMPLE_CONTRACT_2}' # prod comment`,
            `NEXT_PUBLIC_ESCROW_CONTRACT_ID="${SAMPLE_RECIPIENT_C}" # escrow comment`,
          ].join("\n"),
          "utf8",
        );
        fs.writeFileSync(
          path.join(envWebDir, ".env"),
          `NEXT_PUBLIC_VAULT_CONTRACT_ID="${SAMPLE_RECIPIENT_C}"\n`,
          "utf8",
        );
        const envCfg = getConfig({ VEILCASH_ROOT_DIR: tmpEnvRoot } as NodeJS.ProcessEnv);
        expect(envCfg.vaultContractId).toBe(SAMPLE_CONTRACT_2);
        expect(envCfg.escrowContractId).toBe(SAMPLE_RECIPIENT_C);
        expect(hasDeployedContracts(envCfg)).toBe(true);
      } finally {
        fs.rmSync(tmpEnvRoot, { recursive: true, force: true });
      }

      // Numeric Chromium revision sort descending (e.g. 1255 > 1000 > 999)
      expect(
        sortChromiumDirsDescending(
          ["chromium-999", "chromium-1255", "chromium-1000", "ffmpeg-1013"],
          "chromium-",
        ),
      ).toEqual(["chromium-1255", "chromium-1000", "chromium-999"]);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("[SMOKE-LINK-01] @smoke roundtrips voucher and multi-claim drop note links", () => {
    const voucher: NoteLinkPayload = {
      version: 1,
      secret: "0a".repeat(32),
      commitment: "0b".repeat(32),
      leafIndex: 0,
      amountStroops: "25000000",
      totalClaims: 1,
      mode: "voucher",
      currency: "EUR",
      localAmount: "23.15",
      escrowId: "",
      memo: "Invoice #42",
    };
    const voucherUrl = buildNoteLink("https://veilcash.pro", voucher);
    expect(voucherUrl).toContain("https://veilcash.pro/claim#v=1&");
    expect(new URL(voucherUrl).search).toBe("");
    expect(parseNoteLink(voucherUrl)).toEqual(voucher);

    const drop: NoteLinkPayload = {
      version: 1,
      secret: "0c".repeat(32),
      commitment: "0d".repeat(32),
      leafIndex: 12,
      amountStroops: "100000000",
      totalClaims: 5,
      mode: "drop",
      currency: "IDR",
      localAmount: "158000",
      escrowId: SAMPLE_CONTRACT_2,
      memo: "Lebaran Kaget!",
    };
    const dropUrl = buildNoteLink("https://veilcash.pro/claim", drop);
    expect(parseNoteLink(dropUrl)).toEqual(drop);

    const trailingSlashUrl = buildNoteLink("https://veilcash.pro/claim/", voucher);
    expect(new URL(trailingSlashUrl).pathname).toBe("/claim");
    expect(parseNoteLink(trailingSlashUrl)).toEqual(voucher);
  });

  test("[SMOKE-LINK-02] @smoke rejects query secret leaks, BN254 overflows, and invalid modes", () => {
    const baseUrl = "https://veilcash.pro/claim";
    const secret = "11".repeat(32);
    const commitment = "22".repeat(32);

    expect(() =>
      parseNoteLink(`${baseUrl}?s=${secret}#v=1&s=${secret}&c=${commitment}&i=0&a=100&n=1&m=voucher&cur=USD&val=1&esc=&memo=`),
    ).toThrow(/query string/i);

    expect(() => parseNoteLink(baseUrl)).toThrow(/fragment/i);

    const overflowHex = BN254_FR_MODULUS.toString(16).padStart(64, "0");
    const overflowCheck = validateNoteLink({
      version: 1,
      secret: overflowHex,
      commitment,
      leafIndex: 0,
      amountStroops: "10000000",
      totalClaims: 1,
      mode: "voucher",
      currency: "USD",
      localAmount: "1.00",
      escrowId: "",
      memo: "",
    });
    expect(overflowCheck.valid).toBe(false);

    const badVoucher = validateNoteLink({
      version: 1,
      secret,
      commitment,
      leafIndex: 0,
      amountStroops: "10000000",
      totalClaims: 3,
      mode: "voucher",
      currency: "USD",
      localAmount: "1.00",
      escrowId: "",
      memo: "",
    });
    expect(badVoucher.valid).toBe(false);

    const badDrop = validateNoteLink({
      version: 1,
      secret,
      commitment,
      leafIndex: 65536,
      amountStroops: "0",
      totalClaims: 1,
      mode: "drop",
      currency: "GBP" as NoteLinkPayload["currency"],
      localAmount: "1.00",
      escrowId: "",
      memo: "",
    });
    expect(badDrop.valid).toBe(false);
  });

  test("[SMOKE-RCPT-01] @smoke validates ComplianceReceipt schemas and enforces zero sender leak", () => {
    const baseReceipt: ComplianceReceipt = {
      version: 1,
      noteCommitment: "01".repeat(32),
      nullifierHash: "02".repeat(32),
      viewingTag: "03".repeat(32),
      merkleRoot: "04".repeat(32),
      amountUsdc: "50.00",
      localCurrency: "TRY",
      localAmount: "1750.00",
      mode: "voucher",
      recipient: SAMPLE_RECIPIENT_G,
      depositTxHash: "aa".repeat(32),
      claimTxHash: "bb".repeat(32),
      escrowId: null,
      network: "testnet",
      contractId: SAMPLE_RECIPIENT_C,
      issuedAt: "2026-12-20T12:00:00.000Z",
      proofVerified: true,
    };

    expect(validateComplianceReceipt(baseReceipt).valid).toBe(true);
    expect(() => assertNoSenderLeak(baseReceipt, SAMPLE_SENDER)).not.toThrow();

    const passkeyReceipt: ComplianceReceipt = {
      ...baseReceipt,
      recipient: SAMPLE_RECIPIENT_C,
      mode: "drop",
      escrowId: SAMPLE_CONTRACT_2,
    };
    expect(validateComplianceReceipt(passkeyReceipt).valid).toBe(true);

    const badProof = { ...baseReceipt, proofVerified: false };
    expect(validateComplianceReceipt(badProof).valid).toBe(false);

    const sameHash = { ...baseReceipt, claimTxHash: baseReceipt.depositTxHash };
    expect(validateComplianceReceipt(sameHash).valid).toBe(false);

    const leakedSecret = { ...baseReceipt, secret: "ff".repeat(32) };
    expect(validateComplianceReceipt(leakedSecret).valid).toBe(false);

    // Case-insensitive and nested object/array forbidden keys
    for (const badKey of ["Secret", "SENDER", "SenderAddress", "SECRETKEY", "Mnemonic"]) {
      const caseVariant = { ...baseReceipt, [badKey]: "leaked-value" };
      expect(validateComplianceReceipt(caseVariant).valid).toBe(false);
      expect(() =>
        assertNoSenderLeak(caseVariant as unknown as ComplianceReceipt, SAMPLE_SENDER),
      ).toThrow(/Forbidden field/i);
    }

    const nestedLeak = {
      ...baseReceipt,
      metadata: {
        secret: "deadbeef",
        nestedList: [{ SenderAddress: "GOTHERADDRESS" }],
      },
    };
    expect(validateComplianceReceipt(nestedLeak).valid).toBe(false);
    expect(() =>
      assertNoSenderLeak(nestedLeak as unknown as ComplianceReceipt, SAMPLE_SENDER),
    ).toThrow(/Forbidden field/i);

    const leakedSender = { ...baseReceipt, recipient: SAMPLE_SENDER };
    expect(() => assertNoSenderLeak(leakedSender, SAMPLE_SENDER)).toThrow(/leaked/i);
  });

  test("[SMOKE-SRV-01] @smoke serves static assets, blocks traversal, and runs Chromium + WebAuthn CDP", async ({
    page,
  }) => {
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-srv-"));
    let serverClose: (() => Promise<void>) | undefined;
    let cleanupAuth: (() => Promise<void>) | undefined;

    try {
      fs.mkdirSync(path.join(tmpOut, "claim"), { recursive: true });
      fs.mkdirSync(path.join(tmpOut, "circuits"), { recursive: true });

      fs.writeFileSync(
        path.join(tmpOut, "index.html"),
        "<!doctype html><html><body><h1>VeilCash Smoke</h1></body></html>",
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmpOut, "create.html"),
        "<!doctype html><html><body><h1>Create</h1></body></html>",
        "utf8",
      );
      fs.writeFileSync(
        path.join(tmpOut, "claim", "index.html"),
        "<!doctype html><html><body><h1 id='hash-echo'></h1><script>document.getElementById('hash-echo').textContent=location.hash;</script></body></html>",
        "utf8",
      );
      fs.writeFileSync(path.join(tmpOut, "circuits", "test.wasm"), Buffer.from([0x00, 0x61, 0x73, 0x6d]));
      fs.writeFileSync(path.join(tmpOut, "circuits", "test.zkey"), Buffer.from([0x01, 0x02, 0x03]));
      fs.writeFileSync(path.join(tmpOut, "qr.svg"), "<svg xmlns='http://www.w3.org/2000/svg'></svg>", "utf8");

      const srv = await startStaticServer(tmpOut, 0);
      serverClose = srv.close;
      expect(srv.url).toMatch(/^http:\/\/localhost:\d+$/);

      const rootRes = await fetch(`${srv.url}/`);
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers.get("content-type")).toContain("text/html");

      const createRes = await fetch(`${srv.url}/create`);
      expect(createRes.status).toBe(200);
      expect(await createRes.text()).toContain("Create");

      const claimRes = await fetch(`${srv.url}/claim/`);
      expect(claimRes.status).toBe(200);

      const wasmRes = await fetch(`${srv.url}/circuits/test.wasm`);
      expect(wasmRes.status).toBe(200);
      expect(wasmRes.headers.get("content-type")).toBe("application/wasm");

      const zkeyRes = await fetch(`${srv.url}/circuits/test.zkey`);
      expect(zkeyRes.status).toBe(200);
      expect(zkeyRes.headers.get("content-type")).toBe("application/octet-stream");

      const svgRes = await fetch(`${srv.url}/qr.svg`);
      expect(svgRes.status).toBe(200);
      expect(svgRes.headers.get("content-type")).toBe("image/svg+xml");

      const missingWasm = await fetch(`${srv.url}/circuits/missing.wasm`);
      expect(missingWasm.status).toBe(404);

      const rawGetStatus = (rawPath: string): Promise<number> =>
        new Promise((resolve, reject) => {
          const parsed = new URL(srv.url);
          const req = http.request(
            {
              hostname: parsed.hostname,
              port: Number(parsed.port),
              path: rawPath,
              method: "GET",
            },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.on("error", reject);
          req.end();
        });

      expect(await rawGetStatus("/../package.json")).toBe(403);
      expect(await rawGetStatus("/%2e%2e/package.json")).toBe(403);

      // Verify real Chromium (chromium-1255) execution with sentinels + hash preservation + real WebAuthn Passkey creation over http://localhost:<port>
      const sentinels = attachErrorSentinels(page);
      cleanupAuth = await enableVirtualAuthenticator(page);
      await gotoRoute(page, srv.url, "/claim#v=1&s=smoke");
      await expect(page.locator("#hash-echo")).toHaveText("#v=1&s=smoke");

      const webAuthnCreate = await page.evaluate(async () => {
        try {
          const cred = await navigator.credentials.create({
            publicKey: {
              challenge: new Uint8Array(32).fill(7),
              rp: { name: "VeilCash", id: location.hostname },
              user: {
                id: new Uint8Array(16).fill(3),
                name: "smoke@veilcash.pro",
                displayName: "Smoke User",
              },
              pubKeyCredParams: [{ type: "public-key", alg: -7 }],
              authenticatorSelection: {
                authenticatorAttachment: "platform",
                residentKey: "required",
                userVerification: "required",
              },
              timeout: 10_000,
            },
          });
          return {
            ok: Boolean(cred && cred.id),
            hostname: location.hostname,
            type: cred?.type ?? null,
          };
        } catch (err) {
          return {
            ok: false,
            hostname: location.hostname,
            err: String(err),
          };
        }
      });
      expect(webAuthnCreate).toEqual({
        ok: true,
        hostname: "localhost",
        type: "public-key",
      });

      // Cleanup is idempotent
      await cleanupAuth();
      await cleanupAuth();
      cleanupAuth = undefined;

      sentinels.assertNoErrors();

      // Verify checkContractExists handles RPC 404 / empty ledger entries and fundTestnetAccount fails fast on 400
      const mockRpcAndFriendbot = http.createServer((req, res) => {
        if (req.method === "POST") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { entries: [], latestLedger: 123 } }));
          return;
        }
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: 400, detail: "bad public key" }));
      });
      await new Promise<void>((resolve) => mockRpcAndFriendbot.listen(0, "127.0.0.1", resolve));
      try {
        const addr = mockRpcAndFriendbot.address();
        expect(addr && typeof addr !== "string").toBe(true);
        if (addr && typeof addr !== "string") {
          const mockUrl = `http://127.0.0.1:${addr.port}`;
          const missingRes = await checkContractExists(
            "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
            mockUrl,
          );
          expect(missingRes.exists).toBe(false);
          expect(missingRes.executableType).toBeNull();
          expect(missingRes.error).toContain("Could not obtain contract instance");

          const started = Date.now();
          await expect(fundTestnetAccount(SAMPLE_RECIPIENT_G, mockUrl)).rejects.toThrow(
            /Friendbot failed \(400\)/,
          );
          expect(Date.now() - started).toBeLessThan(1000);
        }
      } finally {
        await new Promise<void>((resolve) => mockRpcAndFriendbot.close(() => resolve()));
      }
    } finally {
      if (cleanupAuth) {
        await cleanupAuth();
      }
      if (serverClose) {
        await serverClose();
      }
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  });
});
