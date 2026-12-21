import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_TIERS = new Set(["1", "2", "3", "4", "all"]);

function printHelp() {
  console.log(
    [
      "VeilCash E2E Runner",
      "",
      "Usage:",
      "  node run-e2e.mjs [--tier <1|2|3|4|all>] [--dry-run] [--help]",
      "",
      "Options:",
      "  --tier <value>   Tier to run: 1, 2, 3, 4, or all (default: all)",
      "  --dry-run        Validate TypeScript, helper contracts, and Playwright test discovery without web/out",
      "  --help, -h       Show this help message",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  let tier = "all";
  let dryRun = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (arg === "--tier") {
      const next = argv[i + 1];
      if (!next || next.startsWith("-")) {
        console.error("Error: --tier requires a value (1, 2, 3, 4, or all).");
        process.exit(1);
      }
      tier = next;
      i += 1;
      continue;
    }
    if (arg.startsWith("--tier=")) {
      tier = arg.slice("--tier=".length);
      continue;
    }
    console.error(`Error: Unknown argument "${arg}". Run with --help for usage.`);
    process.exit(1);
  }

  if (!VALID_TIERS.has(tier)) {
    console.error(`Error: Invalid --tier "${tier}". Expected one of: 1, 2, 3, 4, all.`);
    process.exit(1);
  }

  return { tier, dryRun, help };
}

function isDryRunEnv(env) {
  const raw = (env.VEILCASH_DRY_RUN ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

function findSpecFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findSpecFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".spec.ts")) {
      results.push(fullPath);
    }
  }
  return results;
}

function runNodeCli(scriptRelPath, args, env = process.env) {
  const fullScript = path.join(__dirname, scriptRelPath);
  if (!fs.existsSync(fullScript)) {
    console.error(`Error: Missing CLI entrypoint "${fullScript}". Run npm install first.`);
    return Promise.resolve(1);
  }

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fullScript, ...args], {
      cwd: __dirname,
      env,
      stdio: "inherit",
    });

    let settled = false;
    const onSignal = (sig) => {
      if (!child.killed) {
        child.kill(sig);
      }
    };

    const cleanupListeners = () => {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    };

    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      console.error(`Error running ${scriptRelPath}:`, err);
      resolve(1);
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      if (typeof code === "number") {
        resolve(code);
      } else if (signal) {
        resolve(1);
      } else {
        resolve(1);
      }
    });
  });
}

function runTypecheck(env = process.env) {
  console.log("[e2e] Running TypeScript check (tsc --noEmit)...");
  return runNodeCli("node_modules/typescript/bin/tsc", ["--noEmit", "-p", "tsconfig.json"], env);
}

async function main() {
  const { tier, dryRun: dryRunFlag, help } = parseArgs(process.argv.slice(2));
  if (help) {
    printHelp();
    process.exit(0);
  }

  const dryRun = dryRunFlag || isDryRunEnv(process.env);
  const testsDir = path.join(__dirname, "tests");
  const allSpecs = findSpecFiles(testsDir);
  const tierDir = tier === "all" ? testsDir : path.join(testsDir, `tier${tier}`);
  const tierSpecs = tier === "all" ? allSpecs : findSpecFiles(tierDir);
  const grepTag = tier === "all" ? null : `@tier${tier}`;

  if (dryRun) {
    const dryEnv = { ...process.env, VEILCASH_DRY_RUN: "1" };

    const tscStatus = await runTypecheck(dryEnv);
    if (tscStatus !== 0) process.exit(tscStatus);

    console.log("[e2e] Running helper contract self-check via tsx...");
    const selfCheckStatus = await runNodeCli("node_modules/tsx/dist/cli.mjs", ["src/self-check.ts"], dryEnv);
    if (selfCheckStatus !== 0) process.exit(selfCheckStatus);

    if (allSpecs.length === 0) {
      console.log("[dry-run] 0 spec files under tests/ (pre-E2E-M2); typecheck and helper self-checks passed.");
      process.exit(0);
    }

    const useGrep = grepTag && tierSpecs.length > 0 ? grepTag : null;
    if (grepTag && tierSpecs.length === 0) {
      console.log(
        `[dry-run] 0 spec files under tests/tier${tier} yet; verifying @smoke discovery and execution instead.`,
      );
    }

    const listArgs = ["test", "--list", ...(useGrep ? ["--grep", useGrep] : [])];
    console.log(`[e2e] Running Playwright test discovery (${listArgs.join(" ")})...`);
    const listStatus = await runNodeCli("node_modules/@playwright/test/cli.js", listArgs, dryEnv);
    if (listStatus !== 0) process.exit(listStatus);

    const runArgs = [
      "test",
      ...(useGrep ? ["--grep", useGrep] : grepTag ? ["tests/smoke-infra.spec.ts"] : []),
    ];
    console.log(`[e2e] Running Playwright dry-run (${runArgs.join(" ")})...`);
    const testStatus = await runNodeCli("node_modules/@playwright/test/cli.js", runArgs, dryEnv);
    process.exit(testStatus);
  }

  // Live mode
  if (allSpecs.length === 0 || (tier !== "all" && tierSpecs.length === 0)) {
    console.error(
      `[live] Error: No spec files found for tier "${tier}" under ${tierDir}. Live mode will not silently skip.`,
    );
    process.exit(1);
  }

  const rootDir = process.env.VEILCASH_ROOT_DIR?.trim() || "C:\\DATA\\VeilCash";
  const webDir = process.env.VEILCASH_WEB_DIR?.trim() || path.join(rootDir, "web");
  const webOutDir = process.env.VEILCASH_WEB_OUT_DIR?.trim() || path.join(webDir, "out");
  const explicitWebUrl = process.env.VEILCASH_WEB_URL?.trim();

  if (!explicitWebUrl && !fs.existsSync(path.join(webOutDir, "index.html"))) {
    console.error(
      `[live] Error: Neither VEILCASH_WEB_URL nor ${path.join(webOutDir, "index.html")} is available.\n` +
        `Build the Next.js static export into web/out, set VEILCASH_WEB_URL, or pass --dry-run.`,
    );
    process.exit(1);
  }

  const tscStatus = await runTypecheck(process.env);
  if (tscStatus !== 0) process.exit(tscStatus);

  let serverHandle = null;
  const childEnv = { ...process.env };
  try {
    if (!explicitWebUrl) {
      const { startStaticServer } = await import("./src/helpers/static-server.ts");
      serverHandle = await startStaticServer(webOutDir, 0);
      childEnv.VEILCASH_WEB_URL = serverHandle.url;
      console.log(`[live] Serving ${webOutDir} at ${serverHandle.url}`);
    }

    const playArgs = ["test", ...(grepTag ? ["--grep", grepTag] : [])];
    console.log(`[live] Running Playwright (${playArgs.join(" ")})...`);
    const status = await runNodeCli("node_modules/@playwright/test/cli.js", playArgs, childEnv);
    process.exitCode = status;
  } finally {
    if (serverHandle) {
      await serverHandle.close();
    }
  }
}

main().catch((err) => {
  console.error("[e2e] Fatal error:", err);
  process.exit(1);
});
