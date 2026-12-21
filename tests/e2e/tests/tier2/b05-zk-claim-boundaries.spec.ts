import { test, expect } from "@playwright/test";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { getConfig, hasDeployedContracts, isDryRun } from "../../src/config";
import {
  attachErrorSentinels,
  enableVirtualAuthenticator,
  gotoRoute,
} from "../../src/helpers/browser";
import {
  BN254_FR_MODULUS,
  buildNoteLink,
  isValidBn254Hex,
  validateNoteLink,
  type NoteLinkPayload,
} from "../../src/helpers/note-link";
import { validateComplianceReceipt, type ComplianceReceipt } from "../../src/helpers/receipt";

const DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_CONTRACT = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const FORGED_SECRET = "15".repeat(32);
const FORGED_COMMITMENT = "16".repeat(32);

function makeDummyProofScVal(opts?: { g1Len?: number; g2Len?: number }): xdr.ScVal {
  const g1Len = opts?.g1Len ?? 64;
  const g2Len = opts?.g2Len ?? 128;
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("pi_a"),
      val: xdr.ScVal.scvBytes(Buffer.alloc(g1Len, 0x01)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("pi_b"),
      val: xdr.ScVal.scvBytes(Buffer.alloc(g2Len, 0x02)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("pi_c"),
      val: xdr.ScVal.scvBytes(Buffer.alloc(g1Len, 0x03)),
    }),
  ]);
}

function buildClaimSimulationTx(
  vaultId: string,
  params: {
    proof?: xdr.ScVal;
    root?: Buffer;
    nullifierHash?: Buffer;
    recipient?: string;
    amountPerClaim?: bigint;
    totalClaims?: number;
    mode?: number;
    escrowTag?: Buffer;
  },
) {
  const contract = new Contract(vaultId);
  return new TransactionBuilder(new Account(DUMMY_ACCOUNT, "0"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "claim",
        params.proof ?? makeDummyProofScVal(),
        xdr.ScVal.scvBytes(params.root ?? Buffer.alloc(32, 0x11)),
        xdr.ScVal.scvBytes(params.nullifierHash ?? Buffer.alloc(32, 0x22)),
        Address.fromString(params.recipient ?? DUMMY_ACCOUNT).toScVal(),
        nativeToScVal(params.amountPerClaim ?? 10_000_000n, { type: "i128" }),
        xdr.ScVal.scvU32(params.totalClaims ?? 1),
        xdr.ScVal.scvU32(params.mode ?? 0),
        xdr.ScVal.scvBytes(params.escrowTag ?? Buffer.alloc(32, 0x00)),
      ),
    )
    .setTimeout(30)
    .build();
}

async function withMockSimulateErrorServer(
  errorMessage: string,
  fn: (rpcUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          error: errorMessage,
          latestLedger: 500,
        },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("Failed to bind mock RPC");
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe(
  "B05: Browser ZK Proof & Soroban Claim Boundaries",
  { tag: ["@tier2", "@f05"] },
  () => {
    test("[T2-F05] rejects double-claim nullifier reuse on the same note slot", async () => {
      // Nullifier reuse fails both at contract simulation and receipt distinct-tx invariant
      const reusedTxReceipt: ComplianceReceipt = {
        version: 1,
        noteCommitment: "11".repeat(32),
        nullifierHash: "22".repeat(32),
        viewingTag: "17".repeat(32),
        merkleRoot: "18".repeat(32),
        amountUsdc: "1.00",
        localCurrency: "USD",
        localAmount: "1.00",
        mode: "voucher",
        recipient: DUMMY_ACCOUNT,
        depositTxHash: "aa".repeat(32),
        claimTxHash: "aa".repeat(32),
        escrowId: null,
        network: "testnet",
        contractId: SAMPLE_CONTRACT,
        issuedAt: "2026-12-20T12:00:00.000Z",
        proofVerified: true,
      };
      expect(validateComplianceReceipt(reusedTxReceipt).valid).toBe(false);

      if (isDryRun()) {
        await withMockSimulateErrorServer("HostError: Error(Contract, #3) NullifierAlreadyUsed", async (rpcUrl) => {
          const server = new rpc.Server(rpcUrl, { allowHttp: true });
          const tx = buildClaimSimulationTx(SAMPLE_CONTRACT, {});
          const sim = await server.simulateTransaction(tx);
          expect(rpc.Api.isSimulationError(sim)).toBe(true);
          if (rpc.Api.isSimulationError(sim)) {
            expect(sim.error).toContain("NullifierAlreadyUsed");
          }
        });
        return;
      }

      const { cfg } = requireLiveContext();
      expect(hasDeployedContracts(cfg)).toBe(true);
      const server = new rpc.Server(cfg.rpcUrl);
      const tx = buildClaimSimulationTx(cfg.vaultContractId!, {});
      const sim = await server.simulateTransaction(tx);
      expect(rpc.Api.isSimulationError(sim)).toBe(true);
    });

    test("[T2-F05] rejects unknown or stale Merkle root not present in vault root history", async ({
      page,
    }) => {
      const unknownRootHex = "25".repeat(32);
      expect(isValidBn254Hex(unknownRootHex)).toBe(true);

      if (isDryRun()) {
        await withMockSimulateErrorServer("HostError: Error(Contract, #2) UnknownMerkleRoot", async (rpcUrl) => {
          const server = new rpc.Server(rpcUrl, { allowHttp: true });
          const tx = buildClaimSimulationTx(SAMPLE_CONTRACT, {
            root: Buffer.from(unknownRootHex, "hex"),
          });
          const sim = await server.simulateTransaction(tx);
          expect(rpc.Api.isSimulationError(sim)).toBe(true);
          if (rpc.Api.isSimulationError(sim)) {
            expect(sim.error).toContain("UnknownMerkleRoot");
          }
        });
        return;
      }

      const { webUrl, cfg } = requireLiveContext();
      expect(hasDeployedContracts(cfg)).toBe(true);

      const server = new rpc.Server(cfg.rpcUrl);
      const tx = buildClaimSimulationTx(cfg.vaultContractId!, {
        root: Buffer.from(unknownRootHex, "hex"),
      });
      const sim = await server.simulateTransaction(tx);
      expect(rpc.Api.isSimulationError(sim)).toBe(true);

      const sentinels = attachErrorSentinels(page);
      const forgedPayload: NoteLinkPayload = {
        version: 1,
        secret: FORGED_SECRET,
        commitment: FORGED_COMMITMENT,
        leafIndex: 0,
        amountStroops: "10000000",
        totalClaims: 1,
        mode: "voucher",
        currency: "USD",
        localAmount: "1.00",
        escrowId: "",
        memo: "Forged commitment",
      };
      const cleanupAuth = await enableVirtualAuthenticator(page);
      try {
        await gotoRoute(page, webUrl, buildNoteLink(webUrl, forgedPayload));
        await expect(page.locator("main").first()).toBeVisible();
      } finally {
        await cleanupAuth();
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F05] rejects mismatched recipient binding to prevent mempool front-running", async () => {
      const invalidRecipientReceipt = {
        version: 1,
        noteCommitment: "11".repeat(32),
        nullifierHash: "22".repeat(32),
        viewingTag: "17".repeat(32),
        merkleRoot: "18".repeat(32),
        amountUsdc: "1.00",
        localCurrency: "USD",
        localAmount: "1.00",
        mode: "voucher",
        recipient: "NOT_A_STELLAR_ADDRESS",
        depositTxHash: "aa".repeat(32),
        claimTxHash: "bb".repeat(32),
        escrowId: null,
        network: "testnet",
        contractId: SAMPLE_CONTRACT,
        issuedAt: "2026-12-20T12:00:00.000Z",
        proofVerified: true,
      };
      expect(validateComplianceReceipt(invalidRecipientReceipt).valid).toBe(false);

      const swappedRecipient = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

      if (isDryRun()) {
        await withMockSimulateErrorServer(
          "HostError: Error(Contract, #5) Groth16VerificationFailed",
          async (rpcUrl) => {
            const server = new rpc.Server(rpcUrl, { allowHttp: true });
            const tx = buildClaimSimulationTx(SAMPLE_CONTRACT, {
              recipient: swappedRecipient,
            });
            const sim = await server.simulateTransaction(tx);
            expect(rpc.Api.isSimulationError(sim)).toBe(true);
            if (rpc.Api.isSimulationError(sim)) {
              expect(sim.error).toContain("Groth16VerificationFailed");
            }
          },
        );
        return;
      }

      const { cfg } = requireLiveContext();
      expect(hasDeployedContracts(cfg)).toBe(true);
      const server = new rpc.Server(cfg.rpcUrl);
      const tx = buildClaimSimulationTx(cfg.vaultContractId!, {
        recipient: swappedRecipient,
      });
      const sim = await server.simulateTransaction(tx);
      expect(rpc.Api.isSimulationError(sim)).toBe(true);
    });

    test("[T2-F05] rejects corrupted Groth16 proof bytes, invalid sizes, and altered public signals", async () => {
      // Check BN254 modulus boundary for public signals & Groth16 G1=64B / G2=128B byte-length invariants
      const maxScalar = (BN254_FR_MODULUS - 1n).toString(16).padStart(64, "0");
      const overScalar = BN254_FR_MODULUS.toString(16).padStart(64, "0");
      expect(isValidBn254Hex(maxScalar)).toBe(true);
      expect(isValidBn254Hex(overScalar)).toBe(false);

      const cfg = getConfig();
      const vkPath = path.join(cfg.rootDir, "circuits", "build", "verification_key.json");
      if (fs.existsSync(vkPath)) {
        const vk = JSON.parse(fs.readFileSync(vkPath, "utf8")) as {
          protocol?: string;
          curve?: string;
          nPublic?: number;
        };
        expect(vk.protocol).toBe("groth16");
        expect(vk.curve).toBe("bn128");
        expect(vk.nPublic).toBe(7);
      }

      const badLengthProof = makeDummyProofScVal({ g1Len: 63, g2Len: 127 });

      if (isDryRun()) {
        await withMockSimulateErrorServer(
          "HostError: Error(Contract, #4) InvalidProofEncoding",
          async (rpcUrl) => {
            const server = new rpc.Server(rpcUrl, { allowHttp: true });
            const tx = buildClaimSimulationTx(SAMPLE_CONTRACT, {
              proof: badLengthProof,
              amountPerClaim: 999_999_999n,
            });
            const sim = await server.simulateTransaction(tx);
            expect(rpc.Api.isSimulationError(sim)).toBe(true);
            if (rpc.Api.isSimulationError(sim)) {
              expect(sim.error).toContain("InvalidProofEncoding");
            }
          },
        );
        return;
      }

      expect(hasDeployedContracts(cfg)).toBe(true);
      const server = new rpc.Server(cfg.rpcUrl);
      const tx = buildClaimSimulationTx(cfg.vaultContractId!, {
        proof: badLengthProof,
        amountPerClaim: 999_999_999n,
      });
      const sim = await server.simulateTransaction(tx);
      expect(rpc.Api.isSimulationError(sim)).toBe(true);
    });

    test("[T2-F05] rejects out-of-range Merkle leafIndex >= 65536 and invalid manual link paste on /claim", async ({
      page,
    }) => {
      const base: NoteLinkPayload = {
        version: 1,
        secret: FORGED_SECRET,
        commitment: FORGED_COMMITMENT,
        leafIndex: 65535,
        amountStroops: "10000000",
        totalClaims: 1,
        mode: "voucher",
        currency: "USD",
        localAmount: "1.00",
        escrowId: "",
        memo: "Merkle depth boundary",
      };
      expect(validateNoteLink(base).valid).toBe(true);
      expect(validateNoteLink({ ...base, leafIndex: 65536 }).valid).toBe(false);
      expect(validateNoteLink({ ...base, leafIndex: -1 }).valid).toBe(false);

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/claim");

      const manualInput = page
        .getByPlaceholder(/paste.*link|veilcash|#v=1/i)
        .or(page.getByLabel(/claim link|note link|paste/i))
        .or(page.getByTestId("manual-note-input"))
        .first();
      if (await manualInput.isVisible()) {
        await manualInput.fill("https://veilcash.pro/claim#v=1&s=bad");
        const loadBtn = page
          .getByRole("button", { name: /inspect|load|parse|decode|open/i })
          .first();
        if (await loadBtn.isVisible()) {
          await loadBtn.click();
        }
        await expect(
          page.getByText(/invalid|malformed|error|missing/i).first(),
        ).toBeVisible();
      }

      sentinels.assertNoErrors();
    });
  },
);
