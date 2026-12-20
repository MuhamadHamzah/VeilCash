import fs from "node:fs";
import path from "node:path";
import { StrKey } from "@stellar/stellar-sdk";

export interface VeilCashE2EConfig {
  rootDir: string;
  webDir: string;
  webOutDir: string;
  webUrl: string | null;
  vaultContractId: string | null;
  escrowContractId: string | null;
  rpcUrl: string;
  horizonUrl: string;
  friendbotUrl: string;
  usdcSacId: string;
  reflectorForexContractId: string;
  reflectorCexDexContractId: string;
  reflectorAssetsContractId: string;
  dryRun: boolean;
  playwrightExecutable: string | null;
}

const DEFAULT_ROOT_DIR = "C:\\DATA\\VeilCash";
const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";
const DEFAULT_HORIZON_URL = "https://horizon-testnet.stellar.org";
const DEFAULT_FRIENDBOT_URL = "https://friendbot.stellar.org";
const DEFAULT_USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const DEFAULT_REFLECTOR_FOREX = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const DEFAULT_REFLECTOR_CEXDEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const DEFAULT_REFLECTOR_ASSETS = "CA2NWEPNC6BD5KELGJDVWWTXUE7ASDKTNQNL6DN3TGBVWFEWSVVGMUAF";

function nonEmpty(value: string | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractStringField(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const raw = obj[key];
    if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed.length > 0) return trimmed;
    } else if (isPlainRecord(raw)) {
      for (const nestedKey of ["contractId", "contract_id", "id", "address"]) {
        const nestedVal = raw[nestedKey];
        if (typeof nestedVal === "string" && nestedVal.trim().length > 0) {
          return nestedVal.trim();
        }
      }
    }
  }
  return null;
}

function readDeploymentsJson(rootDir: string): { vault: string | null; escrow: string | null } {
  const deploymentsPath = path.join(rootDir, "scripts", "deployments.json");
  if (!fs.existsSync(deploymentsPath)) {
    return { vault: null, escrow: null };
  }

  let parsed: unknown;
  try {
    const raw = fs.readFileSync(deploymentsPath, "utf8");
    parsed = JSON.parse(raw);
  } catch {
    return { vault: null, escrow: null };
  }

  if (!isPlainRecord(parsed)) {
    return { vault: null, escrow: null };
  }

  const vaultKeys = ["vaultContractId", "vault_contract_id", "veilcash_vault", "vault"];
  const escrowKeys = ["escrowContractId", "escrow_contract_id", "veilcash_escrow", "escrow"];

  const candidates: Record<string, unknown>[] = [parsed];
  if (isPlainRecord(parsed.contracts)) candidates.push(parsed.contracts);
  if (isPlainRecord(parsed.testnet)) {
    candidates.push(parsed.testnet);
    if (isPlainRecord(parsed.testnet.contracts)) {
      candidates.push(parsed.testnet.contracts);
    }
  }

  let vault: string | null = null;
  let escrow: string | null = null;
  for (const obj of candidates) {
    if (!vault) vault = extractStringField(obj, vaultKeys);
    if (!escrow) escrow = extractStringField(obj, escrowKeys);
  }

  return { vault, escrow };
}

function parseDotEnvValue(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return "";

  const firstChar = trimmed[0];
  if (firstChar === "\"" || firstChar === "'") {
    const quote = firstChar;
    let unescaped = "";
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (quote === "\"" && ch === "\\" && i + 1 < trimmed.length) {
        const next = trimmed[i + 1];
        if (next === "n") unescaped += "\n";
        else if (next === "r") unescaped += "\r";
        else if (next === "t") unescaped += "\t";
        else unescaped += next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        const rest = trimmed.slice(i + 1).trim();
        if (rest === "" || rest.startsWith("#")) {
          return unescaped;
        }
        break;
      }
      unescaped += ch;
    }
  }

  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && inDouble && i + 1 < trimmed.length) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === "\"" && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "#" && !inSingle && !inDouble) {
      return trimmed.slice(0, i).trim();
    }
  }

  return trimmed;
}

function parseDotEnvFile(filePath: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return result;

  let content: string;
  try {
    content = fs.readFileSync(filePath, "utf8");
  } catch {
    return result;
  }

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) {
      line = line.slice("export ".length).trim();
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    const value = parseDotEnvValue(line.slice(eqIndex + 1));

    if (key.length > 0 && value.length > 0) {
      result[key] = value;
    }
  }

  return result;
}

function readWebEnvFiles(webDir: string): { vault: string | null; escrow: string | null } {
  const envFiles = [".env.local", ".env.production", ".env"];
  const vaultKeys = [
    "NEXT_PUBLIC_VAULT_CONTRACT_ID",
    "NEXT_PUBLIC_VEILCASH_VAULT_CONTRACT_ID",
    "VEILCASH_VAULT_CONTRACT_ID",
  ];
  const escrowKeys = [
    "NEXT_PUBLIC_ESCROW_CONTRACT_ID",
    "NEXT_PUBLIC_VEILCASH_ESCROW_CONTRACT_ID",
    "VEILCASH_ESCROW_CONTRACT_ID",
  ];

  let vault: string | null = null;
  let escrow: string | null = null;

  for (const fileName of envFiles) {
    const parsed = parseDotEnvFile(path.join(webDir, fileName));
    if (!vault) {
      for (const k of vaultKeys) {
        if (parsed[k]) {
          vault = parsed[k];
          break;
        }
      }
    }
    if (!escrow) {
      for (const k of escrowKeys) {
        if (parsed[k]) {
          escrow = parsed[k];
          break;
        }
      }
    }
    if (vault && escrow) break;
  }

  return { vault, escrow };
}

function parseRevisionNumber(dirName: string, prefix: string): number {
  const suffix = dirName.slice(prefix.length);
  const match = /^(\d+)/.exec(suffix);
  return match ? Number(match[1]) : -1;
}

export function sortChromiumDirsDescending(names: string[], prefix: string): string[] {
  return [...names]
    .filter((name) => name.startsWith(prefix))
    .sort((a, b) => {
      const diff = parseRevisionNumber(b, prefix) - parseRevisionNumber(a, prefix);
      return diff !== 0 ? diff : b.localeCompare(a);
    });
}

export function resolveDefaultPlaywrightExecutable(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const localAppData = nonEmpty(env.LOCALAPPDATA);
  if (!localAppData) return null;

  const msPlaywrightDir = path.join(localAppData, "ms-playwright");
  const preferred = path.join(msPlaywrightDir, "chromium-1255", "chrome-win64", "chrome.exe");
  if (fs.existsSync(preferred)) {
    return preferred;
  }

  if (!fs.existsSync(msPlaywrightDir)) {
    return null;
  }

  try {
    const entries = fs.readdirSync(msPlaywrightDir, { withFileTypes: true });
    const dirNames = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    const chromiumDirs = sortChromiumDirsDescending(dirNames, "chromium-");

    for (const dir of chromiumDirs) {
      const candidate = path.join(msPlaywrightDir, dir, "chrome-win64", "chrome.exe");
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }

    const headlessDirs = sortChromiumDirsDescending(dirNames, "chromium_headless_shell-");

    for (const dir of headlessDirs) {
      const candidate = path.join(
        msPlaywrightDir,
        dir,
        "chrome-headless-shell-win64",
        "chrome-headless-shell.exe",
      );
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function isDryRun(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.VEILCASH_DRY_RUN ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function getConfig(env: NodeJS.ProcessEnv = process.env): VeilCashE2EConfig {
  const rootDir = nonEmpty(env.VEILCASH_ROOT_DIR) ?? DEFAULT_ROOT_DIR;
  const webDir = nonEmpty(env.VEILCASH_WEB_DIR) ?? path.join(rootDir, "web");
  const webOutDir = nonEmpty(env.VEILCASH_WEB_OUT_DIR) ?? path.join(webDir, "out");
  const webUrl = nonEmpty(env.VEILCASH_WEB_URL);

  const envVault = nonEmpty(env.VEILCASH_VAULT_CONTRACT_ID);
  const envEscrow = nonEmpty(env.VEILCASH_ESCROW_CONTRACT_ID);

  const deployments = !envVault || !envEscrow ? readDeploymentsJson(rootDir) : { vault: null, escrow: null };
  const webEnv =
    !envVault && !deployments.vault || !envEscrow && !deployments.escrow
      ? readWebEnvFiles(webDir)
      : { vault: null, escrow: null };

  const vaultContractId = envVault ?? deployments.vault ?? webEnv.vault ?? null;
  const escrowContractId = envEscrow ?? deployments.escrow ?? webEnv.escrow ?? null;

  const explicitExecutable = nonEmpty(env.VEILCASH_PLAYWRIGHT_EXECUTABLE);
  const playwrightExecutable = explicitExecutable ?? resolveDefaultPlaywrightExecutable(env);

  return {
    rootDir,
    webDir,
    webOutDir,
    webUrl,
    vaultContractId,
    escrowContractId,
    rpcUrl: nonEmpty(env.VEILCASH_TESTNET_RPC) ?? DEFAULT_RPC_URL,
    horizonUrl: nonEmpty(env.VEILCASH_HORIZON_URL) ?? DEFAULT_HORIZON_URL,
    friendbotUrl: nonEmpty(env.VEILCASH_FRIENDBOT_URL) ?? DEFAULT_FRIENDBOT_URL,
    usdcSacId: nonEmpty(env.VEILCASH_USDC_SAC) ?? DEFAULT_USDC_SAC,
    reflectorForexContractId: nonEmpty(env.VEILCASH_REFLECTOR_FOREX_ID) ?? DEFAULT_REFLECTOR_FOREX,
    reflectorCexDexContractId: nonEmpty(env.VEILCASH_REFLECTOR_CEXDEX_ID) ?? DEFAULT_REFLECTOR_CEXDEX,
    reflectorAssetsContractId: nonEmpty(env.VEILCASH_REFLECTOR_ASSETS_ID) ?? DEFAULT_REFLECTOR_ASSETS,
    dryRun: isDryRun(env),
    playwrightExecutable,
  };
}

export function hasLiveWebBuild(config: VeilCashE2EConfig = getConfig()): boolean {
  return fs.existsSync(path.join(config.webOutDir, "index.html"));
}

export function hasDeployedContracts(config: VeilCashE2EConfig = getConfig()): boolean {
  return Boolean(
    config.vaultContractId &&
      StrKey.isValidContract(config.vaultContractId) &&
      config.escrowContractId &&
      StrKey.isValidContract(config.escrowContractId),
  );
}
