import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CIRCUITS_DIR = path.resolve(__dirname, "..");
const BUILD_DIR = path.join(CIRCUITS_DIR, "build");

mkdirSync(BUILD_DIR, { recursive: true });

const circomArgs = [
  "veilcash_note.circom",
  "--r1cs",
  "--wasm",
  "--sym",
  "--O2",
  "-l",
  "node_modules",
  "-o",
  "build",
];

function resolveHostCircom() {
  const override = process.env.CIRCOM_BIN?.trim();
  if (override) return override;
  const probe =
    process.platform === "win32"
      ? spawnSync("where.exe", ["circom"], { encoding: "utf8" })
      : spawnSync("sh", ["-c", "command -v circom"], { encoding: "utf8" });
  if (probe.status === 0 && probe.stdout) {
    const candidates = probe.stdout
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (process.platform === "win32") {
      const winExec = candidates.find((c) => /\.(exe|com|cmd|bat)$/i.test(c));
      if (winExec) return winExec;
    }
    if (candidates[0]) return candidates[0];
  }
  return null;
}

function spawnCircom(bin, args, cwd) {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(bin)) {
    const comspec = process.env.ComSpec || "cmd.exe";
    const cmdLine = [bin, ...args]
      .map((a) => `"${String(a).replace(/"/g, '""')}"`)
      .join(" ");
    return spawnSync(comspec, ["/d", "/s", "/c", `"${cmdLine}"`], {
      cwd,
      stdio: "inherit",
      shell: false,
      windowsVerbatimArguments: true,
    });
  }
  return spawnSync(bin, args, {
    cwd,
    stdio: "inherit",
    shell: false,
  });
}

console.log("[compile] Running circom veilcash_note.circom...");
const hostCircom = resolveHostCircom();
let res = hostCircom
  ? spawnCircom(hostCircom, circomArgs, CIRCUITS_DIR)
  : { error: new Error("circom not found on PATH"), status: 1 };

if (res.error || res.status !== 0) {
  if (process.platform === "win32") {
    console.log("[compile] Native circom unavailable/blocked; trying WSL2 Ubuntu circom...");
    res = spawnSync(
      "wsl",
      [
        "-d",
        "Ubuntu",
        "-e",
        "bash",
        "-lc",
        'BIN=$(command -v circom || echo /home/xiaozxa/.local/bin/circom); exec "$BIN" "$@"',
        "--",
        ...circomArgs,
      ],
      { cwd: CIRCUITS_DIR, stdio: "inherit" }
    );
  } else if (existsSync("/home/xiaozxa/.local/bin/circom")) {
    res = spawnSync("/home/xiaozxa/.local/bin/circom", circomArgs, {
      cwd: CIRCUITS_DIR,
      stdio: "inherit",
    });
  }
}

if (res.error || res.status !== 0) {
  throw new Error(
    `circom compilation failed (status=${res.status}, error=${res.error?.message ?? "none"})`
  );
}

const r1csPath = path.join(BUILD_DIR, "veilcash_note.r1cs");
const wasmPath = path.join(BUILD_DIR, "veilcash_note_js", "veilcash_note.wasm");
const symPath = path.join(BUILD_DIR, "veilcash_note.sym");

const info = await snarkjs.r1cs.info(r1csPath, console);
console.log("[compile] R1CS summary:", {
  nConstraints: info.nConstraints,
  nPubInputs: info.nPubInputs,
  nOutputs: info.nOutputs,
  nPrvInputs: info.nPrvInputs,
  nVars: info.nVars,
  r1csBytes: statSync(r1csPath).size,
  wasmBytes: statSync(wasmPath).size,
  symBytes: statSync(symPath).size,
});

if (info.nPubInputs !== 7) {
  throw new Error(`Expected 7 public inputs, got ${info.nPubInputs}`);
}

process.exit(0);
