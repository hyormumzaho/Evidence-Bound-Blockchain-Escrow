import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus, freemem, platform, release, arch, type as osType, totalmem } from "node:os";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConstraintNote, ExperimentConfig, ExperimentMetadata } from "./types.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function tryExec(command: string, args: string[]): string | null {
  try {
    return execFileSync(command, args, {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH ?? ""}` },
    }).trim();
  } catch {
    return null;
  }
}

function readFoundryToml(): {
  solc: string;
  optimizer: boolean;
  optimizerRuns: number;
  viaIr: boolean;
  evmVersion: string;
} {
  const text = readFileSync(join(ROOT, "packages/contracts/foundry.toml"), "utf8");
  const pick = (key: string, fallback: string) => {
    const m = text.match(new RegExp(`^${key}\\s*=\\s*"?([^"\\n]+)"?`, "m"));
    return m?.[1]?.trim() ?? fallback;
  };
  return {
    solc: pick("solc", "0.8.38"),
    optimizer: pick("optimizer", "true") === "true",
    optimizerRuns: Number(pick("optimizer_runs", "200")),
    viaIr: pick("via_ir", "false") === "true",
    evmVersion: pick("evm_version", "cancun"),
  };
}

function dependencyVersions(): Record<string, string> {
  const versions: Record<string, string> = {};
  const pkgs = [
    ["@evidencebound/evidence", "packages/evidence/package.json"],
    ["@evidencebound/shared", "packages/shared/package.json"],
    ["@openzeppelin/merkle-tree", "packages/evidence/package.json"],
    ["canonicalize", "packages/evidence/package.json"],
    ["ethereum-cryptography", "packages/evidence/package.json"],
    ["viem", "benchmarks/package.json"],
  ] as const;

  for (const [name, rel] of pkgs) {
    const pkg = JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as {
      version?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    if (name.startsWith("@evidencebound/")) {
      versions[name] = pkg.version ?? "0.1.0";
      continue;
    }
    versions[name] =
      pkg.dependencies?.[name] ?? pkg.devDependencies?.[name] ?? "unknown";
  }

  // OpenZeppelin Contracts pin from remappings / submodule note.
  versions["@openzeppelin/contracts"] = "5.7.0 (foundry lib)";
  return versions;
}

function cpuModel(): string | null {
  const list = cpus();
  return list[0]?.model ?? null;
}

export function collectMetadata(input: {
  config: ExperimentConfig;
  configPath: string;
  constraints: ConstraintNote;
}): ExperimentMetadata {
  const foundry = readFoundryToml();
  const gitCommitHash = tryExec("git", ["rev-parse", "HEAD"]) ?? "unknown";
  const dirtyOut = tryExec("git", ["status", "--porcelain"]);
  const gitDirty = dirtyOut !== null && dirtyOut.length > 0;
  const forgeVersion = tryExec("forge", ["--version"]);
  const anvilVersion = tryExec("anvil", ["--version"]);
  const pnpmVersion = tryExec("pnpm", ["--version"]);

  return {
    experimentId: input.config.experimentId,
    mode: input.config.mode,
    configPath: input.configPath,
    supportedSizes: input.constraints.supportedSizes,
    constraints: input.constraints,
    capturedAt: new Date().toISOString(),
    gitCommitHash,
    gitDirty,
    nodeVersion: process.version,
    pnpmVersion,
    forgeVersion,
    anvilVersion,
    solidityCompiler: foundry.solc,
    optimizer: foundry.optimizer,
    optimizerRuns: foundry.optimizerRuns,
    viaIr: foundry.viaIr,
    evmVersion: foundry.evmVersion,
    chainId: input.config.chainId,
    randomSeed: input.config.randomSeed,
    os: {
      platform: platform(),
      release: release(),
      arch: arch(),
      type: osType(),
    },
    hardware: {
      cpuModel: cpuModel(),
      memoryBytes: totalmem(),
    },
    dependencyVersions: dependencyVersions(),
    foundryProfile: "default",
    measurementLabels: {
      submitTransactionGasUsed:
        "Mined transaction receipt.gasUsed for submitDelivery (includes intrinsic gas + execution).",
      submitGasEstimate:
        "eth_estimateGas for submitDelivery before mining. Estimate only; do not mix with receipt gas.",
      verifyGasEstimate:
        "eth_estimateGas for verifyEvidence (view). Estimate/call gas only; not a mined transaction.",
      offchainTimings:
        "Stage 4.2 separated ops (content hash, leaf commitment, optional/required tree, proof gen, single-item verify). process.hrtime.bigint after warm-up; median and p95 over measuredRuns.",
    },
  };
}

export function repoRoot(): string {
  return ROOT;
}

export function freeMemoryBytes(): number {
  return freemem();
}
