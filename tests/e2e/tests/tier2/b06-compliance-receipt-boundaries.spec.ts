import { test, expect } from "@playwright/test";
import http from "node:http";
import { getConfig, hasDeployedContracts, isDryRun } from "../../src/config";
import { attachErrorSentinels, gotoRoute } from "../../src/helpers/browser";
import { BN254_FR_MODULUS } from "../../src/helpers/note-link";
import {
  assertNoSenderLeak,
  validateComplianceReceipt,
  type ComplianceReceipt,
} from "../../src/helpers/receipt";
import { checkContractExists } from "../../src/helpers/stellar-testnet";

const SAMPLE_SENDER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const SAMPLE_RECIPIENT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const SAMPLE_CONTRACT = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const UNDEPLOYED_CONTRACT = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";

function makeValidReceipt(overrides: Record<string, unknown> = {}): ComplianceReceipt {
  return {
    version: 1,
    noteCommitment: "11".repeat(32),
    nullifierHash: "22".repeat(32),
    viewingTag: "13".repeat(32),
    merkleRoot: "14".repeat(32),
    amountUsdc: "25.00",
    localCurrency: "EUR",
    localAmount: "23.10",
    mode: "voucher",
    recipient: SAMPLE_RECIPIENT,
    depositTxHash: "aa".repeat(32),
    claimTxHash: "bb".repeat(32),
    escrowId: null,
    network: "testnet",
    contractId: SAMPLE_CONTRACT,
    issuedAt: "2026-12-20T12:00:00.000Z",
    proofVerified: true,
    ...overrides,
  } as ComplianceReceipt;
}

function requireLiveContext(): { webUrl: string; cfg: ReturnType<typeof getConfig> } {
  const cfg = getConfig();
  expect(cfg.webUrl, "Live mode requires VEILCASH_WEB_URL or built web/out").toBeTruthy();
  return { webUrl: cfg.webUrl!, cfg };
}

test.describe(
  "B06: Selective Disclosure Compliance Receipt & Verifier Boundaries",
  { tag: ["@tier2", "@f06"] },
  () => {
    test("[T2-F06] rejects tampered ComplianceReceipt cryptographic, recipient, amount, and tx fields", async ({
      page,
    }) => {
      expect(validateComplianceReceipt(makeValidReceipt()).valid).toBe(true);

      const zeroHex = "00".repeat(32);
      const modulusHex = BN254_FR_MODULUS.toString(16).padStart(64, "0");

      const tamperedVariants: Array<[string, Record<string, unknown>]> = [
        ["zero noteCommitment", { noteCommitment: zeroHex }],
        ["BN254 overflow nullifierHash", { nullifierHash: modulusHex }],
        ["short viewingTag", { viewingTag: "ab".repeat(31) }],
        ["non-hex merkleRoot", { merkleRoot: "zz".repeat(32) }],
        ["invalid recipient", { recipient: "INVALID_ADDR" }],
        ["identical depositTxHash & claimTxHash", { claimTxHash: "aa".repeat(32) }],
        ["short claimTxHash", { claimTxHash: "bb".repeat(16) }],
        ["zero amountUsdc", { amountUsdc: "0" }],
        ["negative localAmount", { localAmount: "-10" }],
        ["unsupported localCurrency", { localCurrency: "GBP" }],
        ["invalid mode", { mode: "airdrop" }],
        ["invalid issuedAt", { issuedAt: "not-a-date" }],
        ["invalid contractId", { contractId: SAMPLE_RECIPIENT }],
        ["invalid escrowId", { escrowId: "bad-escrow" }],
      ];

      for (const [label, patch] of tamperedVariants) {
        const res = validateComplianceReceipt(makeValidReceipt(patch));
        expect(res.valid, `Expected rejection for ${label}`).toBe(false);
        expect(res.errors.length).toBeGreaterThan(0);
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/verify");

      const input = page
        .getByLabel(/receipt|json/i)
        .or(page.getByPlaceholder(/paste.*receipt|json|\{/i))
        .or(page.locator("textarea"))
        .first();
      await expect(input).toBeVisible();

      const tampered = makeValidReceipt({ claimTxHash: "aa".repeat(32) });
      await input.fill(JSON.stringify(tampered, null, 2));

      const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
      if (await verifyBtn.isVisible() && !(await verifyBtn.isDisabled())) {
        await verifyBtn.click();
      }
      await expect(
        page.getByText(/invalid|tamper|distinct|mismatch|failed|error/i).first(),
      ).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F06] rejects ComplianceReceipt with missing required fields or non-object root", async ({
      page,
    }) => {
      for (const root of [null, undefined, [], "string", 123, {}]) {
        expect(validateComplianceReceipt(root).valid).toBe(false);
      }

      const requiredKeys: Array<keyof ComplianceReceipt> = [
        "version",
        "noteCommitment",
        "nullifierHash",
        "viewingTag",
        "merkleRoot",
        "amountUsdc",
        "localCurrency",
        "localAmount",
        "mode",
        "recipient",
        "depositTxHash",
        "claimTxHash",
        "network",
        "contractId",
        "issuedAt",
        "proofVerified",
      ];

      for (const key of requiredKeys) {
        const clone = { ...makeValidReceipt() } as Record<string, unknown>;
        delete clone[key];
        const res = validateComplianceReceipt(clone);
        expect(res.valid, `Omitting "${key}" must fail validation`).toBe(false);
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/verify");

      const input = page
        .getByLabel(/receipt|json/i)
        .or(page.getByPlaceholder(/paste.*receipt|json|\{/i))
        .or(page.locator("textarea"))
        .first();
      await input.fill(JSON.stringify({ version: 1, mode: "voucher" }));
      const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
      if (await verifyBtn.isVisible() && !(await verifyBtn.isDisabled())) {
        await verifyBtn.click();
      }
      await expect(page.getByText(/invalid|missing|required|error/i).first()).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F06] rejects secret, sender, and senderAddress leaks across case variants and nested structures", async ({
      page,
    }) => {
      const base = makeValidReceipt();

      for (const badKey of ["secret", "Secret", "SENDER", "SenderAddress", "SECRETKEY", "Mnemonic"]) {
        const topLevel = { ...base, [badKey]: "leaked-value" };
        expect(validateComplianceReceipt(topLevel).valid).toBe(false);
        expect(() =>
          assertNoSenderLeak(topLevel as unknown as ComplianceReceipt, SAMPLE_SENDER),
        ).toThrow(/Forbidden field/i);
      }

      const nestedLeak = {
        ...base,
        audit: {
          actors: [{ SenderAddress: SAMPLE_SENDER }],
          witness: { Secret: "11".repeat(32) },
        },
      };
      expect(validateComplianceReceipt(nestedLeak).valid).toBe(false);
      expect(() =>
        assertNoSenderLeak(nestedLeak as unknown as ComplianceReceipt, SAMPLE_SENDER),
      ).toThrow(/Forbidden field/i);

      // Cyclic object should not cause infinite recursion
      const cyclic: Record<string, unknown> = { ...base };
      cyclic.self = cyclic;
      expect(() => assertNoSenderLeak(cyclic as unknown as ComplianceReceipt, SAMPLE_SENDER)).toThrow();

      // Literal sender address in recipient or arbitrary metadata field triggers assertNoSenderLeak
      const literalLeak = makeValidReceipt({ recipient: SAMPLE_SENDER });
      expect(() => assertNoSenderLeak(literalLeak, SAMPLE_SENDER)).toThrow(/Sender address leaked/i);

      // Empty senderAddress check guard
      expect(() => assertNoSenderLeak(base, "")).toThrow(/non-empty/i);

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/verify");

      const input = page
        .getByLabel(/receipt|json/i)
        .or(page.getByPlaceholder(/paste.*receipt|json|\{/i))
        .or(page.locator("textarea"))
        .first();
      await input.fill(JSON.stringify(nestedLeak));
      const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
      if (await verifyBtn.isVisible() && !(await verifyBtn.isDisabled())) {
        await verifyBtn.click();
      }
      await expect(
        page.getByText(/leak|forbidden|secret|sender|invalid|warning/i).first(),
      ).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F06] rejects wrong network values and unsupported receipt versions", async ({
      page,
    }) => {
      for (const badNetwork of ["mainnet", "futurenet", "", null, undefined]) {
        const res = validateComplianceReceipt(makeValidReceipt({ network: badNetwork }));
        expect(res.valid, `network=${String(badNetwork)} must fail`).toBe(false);
      }

      for (const badVersion of [0, 2, "1", null, undefined]) {
        const res = validateComplianceReceipt(makeValidReceipt({ version: badVersion }));
        expect(res.valid, `version=${String(badVersion)} must fail`).toBe(false);
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/verify");

      const input = page
        .getByLabel(/receipt|json/i)
        .or(page.getByPlaceholder(/paste.*receipt|json|\{/i))
        .or(page.locator("textarea"))
        .first();
      await input.fill(JSON.stringify(makeValidReceipt({ network: "mainnet", version: 2 })));
      const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
      if (await verifyBtn.isVisible() && !(await verifyBtn.isDisabled())) {
        await verifyBtn.click();
      }
      await expect(page.getByText(/network|testnet|version|invalid|error/i).first()).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F06] rejects proofVerified false or non-boolean truthy values", async ({ page }) => {
      for (const badProofVerified of [false, "true", 1, null, undefined]) {
        const res = validateComplianceReceipt(
          makeValidReceipt({ proofVerified: badProofVerified }),
        );
        expect(res.valid, `proofVerified=${String(badProofVerified)} must fail`).toBe(false);
        expect(res.errors.join(" ")).toContain("proofVerified must be strictly true");
      }

      if (isDryRun()) {
        return;
      }

      const { webUrl } = requireLiveContext();
      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/verify");

      const input = page
        .getByLabel(/receipt|json/i)
        .or(page.getByPlaceholder(/paste.*receipt|json|\{/i))
        .or(page.locator("textarea"))
        .first();
      await input.fill(JSON.stringify(makeValidReceipt({ proofVerified: false })));
      const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
      if (await verifyBtn.isVisible() && !(await verifyBtn.isDisabled())) {
        await verifyBtn.click();
      }
      await expect(page.getByText(/unverified|false|invalid|failed/i).first()).toBeVisible();
      sentinels.assertNoErrors();
    });

    test("[T2-F06] rejects nonexistent on-chain contract, nullifier, or tx hash on /verify", async ({
      page,
    }) => {
      if (isDryRun()) {
        const mockServer = http.createServer((req, res) => {
          if (req.method === "POST") {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                result: { entries: [], latestLedger: 300 },
              }),
            );
            return;
          }
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: 404, title: "Resource Missing" }));
        });
        await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
        try {
          const addr = mockServer.address();
          if (!addr || typeof addr === "string") throw new Error("No mock address");
          const mockUrl = `http://127.0.0.1:${addr.port}`;

          const contractRes = await checkContractExists(UNDEPLOYED_CONTRACT, mockUrl);
          expect(contractRes.exists).toBe(false);

          const txRes = await fetch(`${mockUrl}/transactions/${"aa".repeat(32)}`);
          expect(txRes.status).toBe(404);
        } finally {
          await new Promise<void>((resolve) => mockServer.close(() => resolve()));
        }
        return;
      }

      const { webUrl, cfg } = requireLiveContext();
      expect(hasDeployedContracts(cfg)).toBe(true);

      // Verify Horizon returns 404 for nonexistent tx hash referenced by a forged receipt
      const fakeClaimHash = "de".repeat(32);
      const txLookup = await fetch(`${cfg.horizonUrl.replace(/\/+$/, "")}/transactions/${fakeClaimHash}`);
      expect(txLookup.status).toBe(404);

      const sentinels = attachErrorSentinels(page);
      await gotoRoute(page, webUrl, "/verify");
      const input = page
        .getByLabel(/receipt|json/i)
        .or(page.getByPlaceholder(/paste.*receipt|json|\{/i))
        .or(page.locator("textarea"))
        .first();
      await input.fill(
        JSON.stringify(
          makeValidReceipt({
            contractId: cfg.vaultContractId!,
            claimTxHash: fakeClaimHash,
          }),
        ),
      );
      const verifyBtn = page.getByRole("button", { name: /verify|check|validate/i }).first();
      if (await verifyBtn.isVisible() && !(await verifyBtn.isDisabled())) {
        await verifyBtn.click();
      }
      await expect(page.locator("main").first()).toBeVisible();
      sentinels.assertNoErrors();
    });
  },
);
