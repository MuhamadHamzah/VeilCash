import { test, expect } from "@playwright/test";
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { getConfig, hasDeployedContracts, isDryRun } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import { buildNoteLink, parseNoteLink, validateNoteLink } from "../../src/helpers/note-link";
import { validateComplianceReceipt } from "../../src/helpers/receipt";

const SAMPLE_G = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_C = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const ESCROW_C = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";

async function withMockEscrowRpc(
  errorMsg: string,
  fn: (rpcUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          error: errorMsg,
          latestLedger: 777,
        },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("No mock address");
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function buildReleaseFundsTx(escrowContractId: string, caller: string, escrowIdHex: string) {
  const contract = new Contract(escrowContractId);
  return new TransactionBuilder(new Account(caller, "0"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "release_funds",
        xdr.ScVal.scvBytes(Buffer.from(escrowIdHex, "hex")),
        Address.fromString(caller).toScVal(),
      ),
    )
    .setTimeout(30)
    .build();
}

function buildApproveMilestoneTx(escrowContractId: string, approver: string, escrowIdHex: string) {
  const contract = new Contract(escrowContractId);
  return new TransactionBuilder(new Account(approver, "0"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      contract.call(
        "approve_milestone",
        xdr.ScVal.scvBytes(Buffer.from(escrowIdHex, "hex")),
        Address.fromString(approver).toScVal(),
      ),
    )
    .setTimeout(30)
    .build();
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe(
  "B08: Trustless Work & Soroban Milestone Escrow Boundaries",
  { tag: ["@tier2", "@f08"] },
  () => {
    test("[T2-F08] rejects release_funds on an unapproved milestone escrow", async ({ page }) => {
      const escrowIdHex = "ab".repeat(32);
      const lockedLink = buildNoteLink("https://veilcash.pro", {
        version: 1,
        secret: "1b".repeat(32),
        commitment: "1c".repeat(32),
        leafIndex: 0,
        amountStroops: "10000000",
        totalClaims: 1,
        mode: "voucher",
        currency: "USD",
        localAmount: "1.00",
        escrowId: escrowIdHex,
        memo: "Unapproved escrow test",
      });
      expect(parseNoteLink(lockedLink).escrowId).toBe(escrowIdHex);

      if (isDryRun()) {
        await withMockEscrowRpc("HostError: Error(Contract, #2) UnapprovedMilestone", async (rpcUrl) => {
          const server = new rpc.Server(rpcUrl, { allowHttp: true });
          const sim = await server.simulateTransaction(
            buildReleaseFundsTx(ESCROW_C, SAMPLE_G, escrowIdHex),
          );
          expect(rpc.Api.isSimulationError(sim)).toBe(true);
          if (rpc.Api.isSimulationError(sim)) {
            expect(sim.error).toContain("UnapprovedMilestone");
          }
        });
        return;
      }

      const { webUrl, cfg } = requireLiveContext();
      expect(hasDeployedContracts(cfg)).toBe(true);

      const server = new rpc.Server(cfg.rpcUrl);
      const sim = await server.simulateTransaction(
        buildReleaseFundsTx(cfg.escrowContractId!, SAMPLE_G, escrowIdHex),
      );
      expect(rpc.Api.isSimulationError(sim)).toBe(true);

      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/escrow");
      await expect(page.locator("main").first()).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F08] rejects unauthorized approver and unauthorized releaser addresses", async () => {
      const escrowIdHex = "cd".repeat(32);
      const unauthorized = Keypair.random().publicKey();

      if (isDryRun()) {
        await withMockEscrowRpc("HostError: Error(Contract, #1) Unauthorized", async (rpcUrl) => {
          const server = new rpc.Server(rpcUrl, { allowHttp: true });
          const approveSim = await server.simulateTransaction(
            buildApproveMilestoneTx(ESCROW_C, unauthorized, escrowIdHex),
          );
          const releaseSim = await server.simulateTransaction(
            buildReleaseFundsTx(ESCROW_C, unauthorized, escrowIdHex),
          );
          expect(rpc.Api.isSimulationError(approveSim)).toBe(true);
          expect(rpc.Api.isSimulationError(releaseSim)).toBe(true);
        });
        return;
      }

      const { cfg } = requireLiveContext();
      expect(hasDeployedContracts(cfg)).toBe(true);

      const server = new rpc.Server(cfg.rpcUrl);
      const approveSim = await server.simulateTransaction(
        buildApproveMilestoneTx(cfg.escrowContractId!, unauthorized, escrowIdHex),
      );
      const releaseSim = await server.simulateTransaction(
        buildReleaseFundsTx(cfg.escrowContractId!, unauthorized, escrowIdHex),
      );
      expect(rpc.Api.isSimulationError(approveSim)).toBe(true);
      expect(rpc.Api.isSimulationError(releaseSim)).toBe(true);
    });

    test("[T2-F08] rejects double-release on an already released milestone escrow", async () => {
      const escrowIdHex = "ef".repeat(32);

      if (isDryRun()) {
        await withMockEscrowRpc("HostError: Error(Contract, #4) AlreadyReleased", async (rpcUrl) => {
          const server = new rpc.Server(rpcUrl, { allowHttp: true });
          const sim = await server.simulateTransaction(
            buildReleaseFundsTx(ESCROW_C, SAMPLE_G, escrowIdHex),
          );
          expect(rpc.Api.isSimulationError(sim)).toBe(true);
          if (rpc.Api.isSimulationError(sim)) {
            expect(sim.error).toContain("AlreadyReleased");
          }
        });
        return;
      }

      const { cfg } = requireLiveContext();
      expect(hasDeployedContracts(cfg)).toBe(true);
      const server = new rpc.Server(cfg.rpcUrl);
      const sim = await server.simulateTransaction(
        buildReleaseFundsTx(cfg.escrowContractId!, SAMPLE_G, escrowIdHex),
      );
      expect(rpc.Api.isSimulationError(sim)).toBe(true);
    });

    test("[T2-F08] falls back cleanly to veilcash_escrow when NEXT_PUBLIC_TW_API_KEY is unset", async ({
      page,
    }) => {
      const cfg = getConfig();
      const envExamplePath = path.join(cfg.webDir, ".env.example");
      expect(fs.existsSync(envExamplePath)).toBe(true);
      const envExample = fs.readFileSync(envExamplePath, "utf8");
      expect(envExample).toMatch(/^NEXT_PUBLIC_TW_API_KEY=\s*$/m);

      // Verify getConfig resolves escrowContractId from .env.local without requiring NEXT_PUBLIC_TW_API_KEY
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "veilcash-e2e-"));
      try {
        const webDir = path.join(tmpRoot, "web");
        fs.mkdirSync(webDir, { recursive: true });
        fs.writeFileSync(
          path.join(webDir, ".env.local"),
          `NEXT_PUBLIC_VAULT_CONTRACT_ID="${SAMPLE_C}"\nNEXT_PUBLIC_ESCROW_CONTRACT_ID="${ESCROW_C}"\n`,
          "utf8",
        );
        const isolatedCfg = getConfig({ VEILCASH_ROOT_DIR: tmpRoot } as NodeJS.ProcessEnv);
        expect(isolatedCfg.escrowContractId).toBe(ESCROW_C);
        expect(hasDeployedContracts(isolatedCfg)).toBe(true);
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/escrow");
      await expect(page.locator("main").first()).toBeVisible();

      await gotoRoute(page, webUrl, "/create");
      const escrowToggle = page
        .getByRole("switch", { name: /escrow|trustless work|milestone/i })
        .or(page.getByLabel(/escrow|trustless work|milestone/i))
        .or(page.getByTestId("escrow-toggle"))
        .first();
      if (await escrowToggle.isVisible()) {
        await escrowToggle.click();
        await expect(
          page.getByLabel(/milestone|approver|escrow/i).first(),
        ).toBeVisible();
      }
      sentinels.assertNoErrors();
    });

    test("[T2-F08] rejects malformed escrowId and invalid zero or negative milestone amounts", async ({
      page,
    }) => {
      for (const badEscrow of ["bad escrow!@#", "x".repeat(129), "escrow/slash", "escrow:colon"]) {
        const linkRes = validateNoteLink({
          version: 1,
          secret: "1d".repeat(32),
          commitment: "1e".repeat(32),
          leafIndex: 0,
          amountStroops: "10000000",
          totalClaims: 1,
          mode: "voucher",
          currency: "USD",
          localAmount: "1.00",
          escrowId: badEscrow,
          memo: "Bad escrow",
        });
        expect(linkRes.valid, `NoteLink escrowId="${badEscrow}" must fail`).toBe(false);

        const rcptRes = validateComplianceReceipt({
          version: 1,
          noteCommitment: "1e".repeat(32),
          nullifierHash: "1f".repeat(32),
          viewingTag: "21".repeat(32),
          merkleRoot: "22".repeat(32),
          amountUsdc: "1.00",
          localCurrency: "USD",
          localAmount: "1.00",
          mode: "voucher",
          recipient: SAMPLE_G,
          depositTxHash: "aa".repeat(32),
          claimTxHash: "bb".repeat(32),
          escrowId: badEscrow,
          network: "testnet",
          contractId: SAMPLE_C,
          issuedAt: "2026-12-20T12:00:00.000Z",
          proofVerified: true,
        });
        expect(rcptRes.valid, `Receipt escrowId="${badEscrow}" must fail`).toBe(false);
      }

      expect(StrKey.isValidContract(ESCROW_C)).toBe(true);

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/escrow");

      const amountInput = page
        .getByLabel(/amount|usdc/i)
        .or(page.getByTestId("escrow-amount-input"))
        .first();
      if (await amountInput.isVisible()) {
        await amountInput.fill("-10");
        const submitBtn = page
          .getByRole("button", { name: /initialize|create|fund/i })
          .first();
        if (await submitBtn.isVisible() && !(await submitBtn.isDisabled())) {
          await submitBtn.click();
          await expect(page.getByText(/invalid|positive|amount|error/i).first()).toBeVisible();
        }
      }
      sentinels.assertNoErrors();
    });
  },
);
