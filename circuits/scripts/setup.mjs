import { spawnSync } from "node:child_process";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import * as snarkjs from "snarkjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CIRCUITS_DIR = path.resolve(__dirname, "..");
const BUILD_DIR = path.join(CIRCUITS_DIR, "build");
const PTAU_DIR = path.join(CIRCUITS_DIR, "ptau");

mkdirSync(BUILD_DIR, { recursive: true });
mkdirSync(PTAU_DIR, { recursive: true });

const r1csPath = path.join(BUILD_DIR, "veilcash_note.r1cs");
if (!existsSync(r1csPath)) {
  throw new Error(`Missing ${r1csPath}. Run 'npm run compile' first.`);
}

const info = await snarkjs.r1cs.info(r1csPath);
const minPower = info.nConstraints <= 8192 ? 13 : 14;
console.log(
  `[setup] Constraints: ${info.nConstraints}, selected Powers of Tau k=${minPower} (2^${minPower}=${1 << minPower})`
);

const ppotFilename = `ppot_0080_${minPower}.ptau`;
const ppotUrl = `https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/${ppotFilename}`;
const ppotPath = path.join(PTAU_DIR, ppotFilename);
const localFinalPath = path.join(PTAU_DIR, `local_${minPower}_final.ptau`);

async function downloadPtau(url, destPath) {
  const tmpPath = `${destPath}.tmp`;
  rmSync(tmpPath, { force: true });

  // Try curl first (handles TLS/HTTP2 retries reliably on large S3 files), then Node fetch
  const curlRes = spawnSync("curl", ["-fsSL", "--retry", "2", "-o", tmpPath, url], {
    stdio: "inherit",
  });
  if (curlRes.status === 0 && existsSync(tmpPath) && statSync(tmpPath).size > 1_000_000) {
    renameSync(tmpPath, destPath);
    return;
  }
  rmSync(tmpPath, { force: true });

  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  const expectedLen = Number(res.headers.get("content-length") ?? "0");
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmpPath));
  const actualLen = statSync(tmpPath).size;
  if (expectedLen > 0 && actualLen !== expectedLen) {
    rmSync(tmpPath, { force: true });
    throw new Error(`Incomplete download: got ${actualLen} of ${expectedLen} bytes`);
  }
  renameSync(tmpPath, destPath);
}

let ptauPath = ppotPath;
if (!existsSync(ppotPath) || statSync(ppotPath).size === 0) {
  console.log(`[setup] Downloading ${ppotUrl}...`);
  try {
    await downloadPtau(ppotUrl, ppotPath);
    console.log(`[setup] Downloaded ${ppotFilename} (${statSync(ppotPath).size} bytes)`);
  } catch (err) {
    rmSync(`${ppotPath}.tmp`, { force: true });
    rmSync(ppotPath, { force: true });
    ptauPath = localFinalPath;
    if (existsSync(localFinalPath) && statSync(localFinalPath).size > 0) {
      console.warn(
        `[setup] Download failed (${err.message}); reusing cached ${localFinalPath} (${statSync(localFinalPath).size} bytes)`
      );
    } else {
      console.warn(
        `[setup] Download failed (${err.message}); falling back to local snarkjs powersoftau...`
      );
      const localNew = path.join(PTAU_DIR, `local_${minPower}_0000.ptau`);
      const localContrib = path.join(PTAU_DIR, `local_${minPower}_0001.ptau`);
      const curve = await snarkjs.curves.getCurveFromName("bn128");
      await snarkjs.powersOfTau.newAccumulator(curve, minPower, localNew);
      await snarkjs.powersOfTau.contribute(
        localNew,
        localContrib,
        "VeilCash Local Fallback",
        "veilcash-local-entropy-fallback-2026"
      );
      await snarkjs.powersOfTau.preparePhase2(localContrib, localFinalPath);
      console.log(
        `[setup] Generated local fallback ptau: ${localFinalPath} (${statSync(localFinalPath).size} bytes)`
      );
    }
  }
} else {
  console.log(`[setup] Using cached ${ppotPath} (${statSync(ppotPath).size} bytes)`);
}

const zkey0Path = path.join(BUILD_DIR, "veilcash_note_0000.zkey");
const zkeyFinalPath = path.join(BUILD_DIR, "veilcash_note_final.zkey");
const vkPath = path.join(BUILD_DIR, "verification_key.json");

console.log("[setup] Running groth16 setup (newZKey)...");
await snarkjs.zKey.newZKey(r1csPath, ptauPath, zkey0Path);

console.log("[setup] Applying phase-2 beacon...");
await snarkjs.zKey.beacon(
  zkey0Path,
  zkeyFinalPath,
  "VeilCash Phase 2 Beacon",
  "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
  10
);

console.log("[setup] Exporting verification_key.json...");
const vk = await snarkjs.zKey.exportVerificationKey(zkeyFinalPath);
writeFileSync(vkPath, JSON.stringify(vk, null, 2) + "\n", "utf8");

console.log("[setup] Artifacts ready:", {
  zkeyFinalBytes: statSync(zkeyFinalPath).size,
  vkBytes: statSync(vkPath).size,
  nPublic: vk.nPublic,
  icLength: vk.IC.length,
});

process.exit(0);
