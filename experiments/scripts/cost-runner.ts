/**
 * Receipt-gas cost runner for the three evidence-commitment strategies.
 * Starts a private Anvil, deploys once, and reverts to that snapshot before every
 * strategy scenario so cold/warm storage does not favor a later strategy.
 * Does not write experiments/results/latest.json. The Measurements page keeps
 * using the existing experiment:small / experiment:full output.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus, arch, platform, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildExport, buildManifest, hashFileBytes, keccak256Utf8 } from "../../packages/evidence/src/index.ts";
import type { EvidenceExport, Hex } from "../../packages/shared/src/index.ts";

const SUITE = process.argv[2] === "full" ? "full" : "smoke";
const RPC = "http://127.0.0.1:8549";
const CHAIN_ID = 31337;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CONTRACTS = join(ROOT, "packages/contracts");
const PAYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PROVIDER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const ARBITRATOR_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";

type Strategy = "individual-hash" | "manifest-hash" | "merkle-root";
type Phase =
  | "create"
  | "approve"
  | "fund"
  | "submit"
  | "request_revision"
  | "accept"
  | "dispute"
  | "settle"
  | "withdraw"
  | "cancel";

type Workloads = {
  generatorVersion: string;
  seed: string;
  artifactBytes: number;
  evidenceType: string;
  amountBaseUnits: string;
  reviewPeriodSeconds: number;
  revisionWindowSeconds: number;
  suites: Record<string, { artifactCounts: number[]; countedScenarios: string[]; onceScenarios: string[] }>;
};

type CostRow = {
  run_id: string;
  git_commit: string;
  dirty_flag: boolean;
  strategy: Strategy;
  scenario: string;
  function_name: Phase;
  contract_function: string;
  artifact_count: number;
  delivery_version: number;
  gas_used: number | null;
  calldata_bytes: number;
  calldata_zero_bytes: number;
  calldata_nonzero_bytes: number;
  evidence_storage_slots_written: number | null;
  tx_success: boolean;
  revert_reason: string;
  tx_hash: string;
  escrow_id: string;
  lifecycle_id: string;
  artifact_bytes: number;
  evidence_type: string;
};

const workloads = JSON.parse(readFileSync(join(ROOT, "experiments/scenarios/cost-workloads.json"), "utf8")) as Workloads;
const suite = workloads.suites[SUITE];
if (!suite) throw new Error(`Unknown suite ${SUITE}`);

const rows: CostRow[] = [];
let runId = "";
let gitCommit = "";
let dirty = false;
let snapshotId = "";

function tool(bin: string, args: string[], cwd?: string): string {
  const result = spawnSync(bin, args, { encoding: "utf8", cwd });
  if (result.status !== 0) {
    throw new Error(`${bin} ${args.join(" ")}\n${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

function numeric(value: string | number | undefined): number {
  if (typeof value === "number") return value;
  if (!value) throw new Error("missing number");
  return value.startsWith("0x") ? Number(BigInt(value)) : Number(value);
}

function addressOf(key: string): string {
  return tool("cast", ["wallet", "address", "--private-key", key]);
}

function splitCalldata(hex: string): { total: number; zero: number; nonzero: number } {
  const body = hex.startsWith("0x") ? hex.slice(2) : hex;
  let zero = 0;
  let nonzero = 0;
  for (let index = 0; index < body.length; index += 2) {
    if (body.slice(index, index + 2).toLowerCase() === "00") zero += 1;
    else nonzero += 1;
  }
  return { total: body.length / 2, zero, nonzero };
}

function fileBytes(index: number): Uint8Array {
  return Uint8Array.from(Buffer.from(keccak256Utf8(`${workloads.seed}:file:${index}`).slice(2), "hex"));
}

function salt(index: number): Hex {
  return keccak256Utf8(`${workloads.seed}:salt:${index}`);
}

function buildDelivery(contract: string, escrowId: number, count: number, deliveryVersion: number): EvidenceExport {
  const manifest = buildManifest({
    chainId: CHAIN_ID,
    escrowContract: contract,
    escrowId,
    deliveryVersion,
    items: Array.from({ length: count }, (_, index) => {
      const bytes = fileBytes(index);
      return {
        index,
        evidenceType: workloads.evidenceType,
        contentHash: hashFileBytes(bytes),
        salt: salt(index),
        byteLength: bytes.byteLength,
        storageKey: `cost${workloads.seed}${index}`.replace(/[^a-z0-9]/gi, "").slice(0, 32),
      };
    }),
  });
  return buildExport(manifest);
}

function freshSnapshot(): string {
  return tool("cast", ["rpc", "evm_snapshot", "--rpc-url", RPC]).replaceAll('"', "");
}

function resetToDeploy(): void {
  const reverted = tool("cast", ["rpc", "evm_revert", snapshotId, "--rpc-url", RPC]).replaceAll('"', "");
  if (reverted !== "true") throw new Error(`Anvil snapshot revert failed: ${reverted}`);
  snapshotId = freshSnapshot();
}

function evidenceSlotsWritten(txHash: string, escrow: string): number {
  const traceRaw = tool("cast", [
    "rpc",
    "debug_traceTransaction",
    txHash,
    JSON.stringify({ tracer: "prestateTracer", tracerConfig: { diffMode: true } }),
    "--rpc-url",
    RPC,
  ]);
  const trace = JSON.parse(traceRaw) as {
    pre?: Record<string, { storage?: Record<string, string> }>;
    post?: Record<string, { storage?: Record<string, string> }>;
  };
  const key = escrow.toLowerCase();
  const pre = trace.pre?.[key]?.storage ?? {};
  const post = trace.post?.[key]?.storage ?? {};
  let written = 0;
  for (const [slot, value] of Object.entries(post)) {
    const before = pre[slot] ?? "0x0";
    if (BigInt(before) === 0n && BigInt(value) !== 0n) written += 1;
  }
  return written;
}

function send(key: string, to: string, signature: string, args: string[]): { hash: string; gasUsed: number; status: string; input: string } {
  const output = tool("cast", ["send", "--json", "--rpc-url", RPC, "--private-key", key, to, signature, ...args]);
  const receipt = JSON.parse(output) as { transactionHash?: string; gasUsed?: string | number; status?: string };
  if (!receipt.transactionHash) throw new Error(`No transaction hash: ${output.slice(0, 300)}`);
  const input = tool("cast", ["tx", receipt.transactionHash, "input", "--rpc-url", RPC]);
  const success = receipt.status === "1" || receipt.status === "0x1";
  return {
    hash: receipt.transactionHash,
    gasUsed: numeric(receipt.gasUsed),
    status: success ? "1" : "0",
    input,
  };
}

function record(input: {
  strategy: Strategy;
  scenario: string;
  phase: Phase;
  contractFunction: string;
  artifactCount: number;
  deliveryVersion: number;
  lifecycleId: string;
  escrowId: string;
  to: string;
  key: string;
  signature: string;
  args: string[];
  traceEvidence: boolean;
}): void {
  const planned = splitCalldata(tool("cast", ["calldata", input.signature, ...input.args]));
  try {
    const receipt = send(input.key, input.to, input.signature, input.args);
    const bytes = splitCalldata(receipt.input);
    const slots = input.traceEvidence ? evidenceSlotsWritten(receipt.hash, input.to) : 0;
    rows.push({
      run_id: runId,
      git_commit: gitCommit,
      dirty_flag: dirty,
      strategy: input.strategy,
      scenario: input.scenario,
      function_name: input.phase,
      contract_function: input.contractFunction,
      artifact_count: input.artifactCount,
      delivery_version: input.deliveryVersion,
      gas_used: receipt.gasUsed,
      calldata_bytes: bytes.total,
      calldata_zero_bytes: bytes.zero,
      calldata_nonzero_bytes: bytes.nonzero,
      evidence_storage_slots_written: slots,
      tx_success: receipt.status === "1",
      revert_reason: receipt.status === "1" ? "" : "status 0",
      tx_hash: receipt.hash,
      escrow_id: input.escrowId,
      lifecycle_id: input.lifecycleId,
      artifact_bytes: workloads.artifactBytes,
      evidence_type: workloads.evidenceType,
    });
  } catch (err) {
    rows.push({
      run_id: runId,
      git_commit: gitCommit,
      dirty_flag: dirty,
      strategy: input.strategy,
      scenario: input.scenario,
      function_name: input.phase,
      contract_function: input.contractFunction,
      artifact_count: input.artifactCount,
      delivery_version: input.deliveryVersion,
      gas_used: null,
      calldata_bytes: planned.total,
      calldata_zero_bytes: planned.zero,
      calldata_nonzero_bytes: planned.nonzero,
      evidence_storage_slots_written: null,
      tx_success: false,
      revert_reason: err instanceof Error ? err.message.slice(0, 500) : "send failed",
      tx_hash: "",
      escrow_id: input.escrowId,
      lifecycle_id: input.lifecycleId,
      artifact_bytes: workloads.artifactBytes,
      evidence_type: workloads.evidenceType,
    });
  }
}

function chainNow(): number {
  return Number(tool("cast", ["block", "latest", "--rpc-url", RPC, "--field", "timestamp"]).split(/\s+/)[0]);
}

function txTimestamp(hash: string): number {
  const block = tool("cast", ["receipt", hash, "blockNumber", "--rpc-url", RPC]).split(/\s+/)[0] ?? "";
  return Number(tool("cast", ["block", block, "--rpc-url", RPC, "--field", "timestamp"]).split(/\s+/)[0]);
}

function warpTo(timestamp: number) {
  tool("cast", ["rpc", "anvil_setNextBlockTimestamp", String(timestamp), "--rpc-url", RPC]);
}

function openAndMaybeFund(input: {
  strategy: Strategy;
  scenario: string;
  escrow: string;
  artifactCount: number;
  lifecycleId: string;
  deliveryDeadline: number;
  reviewPeriod?: number;
  fund: boolean;
}): { escrowId: string; version: number } {
  const agreement = keccak256Utf8(`${workloads.seed}:agreement:${input.lifecycleId}`);
  const template = keccak256Utf8("website-milestone-v1");
  const provider = addressOf(PROVIDER_KEY);
  const arbitrator = addressOf(ARBITRATOR_KEY);
  const common = {
    strategy: input.strategy,
    scenario: input.scenario,
    artifactCount: input.artifactCount,
    deliveryVersion: 0,
    lifecycleId: input.lifecycleId,
    escrowId: "",
  };
  record({
    ...common,
    phase: "create",
    contractFunction: "createEscrow",
    to: input.escrow,
    key: PAYER_KEY,
    signature: "createEscrow(address,address,uint256,uint64,uint64,uint64,bytes32,bytes32)",
    args: [
      provider,
      arbitrator,
      workloads.amountBaseUnits,
      String(input.deliveryDeadline),
      String(input.reviewPeriod ?? workloads.reviewPeriodSeconds),
      String(workloads.revisionWindowSeconds),
      agreement,
      template,
    ],
    traceEvidence: false,
  });
  const nextId = Number(tool("cast", ["call", input.escrow, "nextEscrowId()(uint256)", "--rpc-url", RPC]).split(/\s+/)[0]);
  const escrowId = String(nextId - 1);
  for (const row of rows) {
    if (row.lifecycle_id === input.lifecycleId && row.escrow_id === "") row.escrow_id = escrowId;
  }
  record({
    ...common,
    escrowId,
    phase: "approve",
    contractFunction: "approveAgreement",
    to: input.escrow,
    key: PROVIDER_KEY,
    signature: "approveAgreement(uint256,bytes32)",
    args: [escrowId, agreement],
    traceEvidence: false,
  });
  if (!input.fund) return { escrowId, version: 0 };
  const token = tool("cast", ["call", input.escrow, "token()(address)", "--rpc-url", RPC]).split(/\s+/)[0] ?? "";
  record({
    ...common,
    escrowId,
    phase: "approve",
    contractFunction: "token.approve",
    to: token,
    key: PAYER_KEY,
    signature: "approve(address,uint256)",
    args: [input.escrow, workloads.amountBaseUnits],
    traceEvidence: false,
  });
  record({
    ...common,
    escrowId,
    phase: "fund",
    contractFunction: "fund",
    to: input.escrow,
    key: PAYER_KEY,
    signature: "fund(uint256)",
    args: [escrowId],
    traceEvidence: false,
  });
  return { escrowId, version: 0 };
}

function submit(input: {
  strategy: Strategy;
  scenario: string;
  escrow: string;
  escrowId: string;
  lifecycleId: string;
  artifactCount: number;
  deliveryVersion: number;
}): string {
  const evidence = buildDelivery(input.escrow, Number(input.escrowId), input.artifactCount, input.deliveryVersion);
  const count = String(evidence.declaredItemCount);
  const common = {
    strategy: input.strategy,
    scenario: input.scenario,
    phase: "submit" as const,
    contractFunction: "submitDelivery",
    artifactCount: input.artifactCount,
    deliveryVersion: input.deliveryVersion,
    lifecycleId: input.lifecycleId,
    escrowId: input.escrowId,
    to: input.escrow,
    key: PROVIDER_KEY,
    traceEvidence: true,
  };
  if (input.strategy === "individual-hash") {
    record({
      ...common,
      signature: "submitDelivery(uint256,bytes32[])",
      args: [input.escrowId, `[${evidence.leaves.map((leaf) => leaf.leafHash).join(",")}]`],
    });
  } else if (input.strategy === "manifest-hash") {
    record({
      ...common,
      signature: "submitDelivery(uint256,bytes32,uint32)",
      args: [input.escrowId, evidence.manifestHash, count],
    });
  } else {
    record({
      ...common,
      signature: "submitDelivery(uint256,bytes32,uint32)",
      args: [input.escrowId, evidence.root, count],
    });
  }
  const latest = rows[rows.length - 1];
  return latest?.tx_hash ?? "";
}

function act(input: {
  strategy: Strategy;
  scenario: string;
  phase: Phase;
  contractFunction: string;
  escrow: string;
  escrowId: string;
  lifecycleId: string;
  artifactCount: number;
  deliveryVersion: number;
  key: string;
  signature: string;
  args: string[];
}) {
  record({
    strategy: input.strategy,
    scenario: input.scenario,
    phase: input.phase,
    contractFunction: input.contractFunction,
    artifactCount: input.artifactCount,
    deliveryVersion: input.deliveryVersion,
    lifecycleId: input.lifecycleId,
    escrowId: input.escrowId,
    to: input.escrow,
    key: input.key,
    signature: input.signature,
    args: input.args,
    traceEvidence: false,
  });
}

function withdraw(input: {
  strategy: Strategy;
  scenario: string;
  escrow: string;
  escrowId: string;
  lifecycleId: string;
  artifactCount: number;
  deliveryVersion: number;
  key: string;
}) {
  act({
    ...input,
    phase: "withdraw",
    contractFunction: "withdraw",
    signature: "withdraw(uint256)",
    args: [input.escrowId],
  });
}

function runScenario(strategy: Strategy, escrow: string, scenario: string, artifactCount: number) {
  const lifecycleId = `${strategy}|${scenario}|n=${artifactCount}|${rows.length}`;
  resetToDeploy();
  if (scenario === "cancel-unfunded") {
    const opened = openAndMaybeFund({
      strategy,
      scenario,
      escrow,
      artifactCount: 0,
      lifecycleId,
      deliveryDeadline: chainNow() + 7 * 24 * 3600,
      fund: false,
    });
    act({
      strategy,
      scenario,
      phase: "cancel",
      contractFunction: "cancelUnfunded",
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount: 0,
      deliveryVersion: 0,
      key: PAYER_KEY,
      signature: "cancelUnfunded(uint256)",
      args: [opened.escrowId],
    });
    return;
  }

  if (scenario === "missed-delivery") {
    const deadline = chainNow() + 180;
    const opened = openAndMaybeFund({
      strategy,
      scenario,
      escrow,
      artifactCount: 0,
      lifecycleId,
      deliveryDeadline: deadline,
      fund: true,
    });
    warpTo(deadline + 1);
    act({
      strategy,
      scenario,
      phase: "settle",
      contractFunction: "claimMissedDeliveryRefund",
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount: 0,
      deliveryVersion: 0,
      key: PAYER_KEY,
      signature: "claimMissedDeliveryRefund(uint256)",
      args: [opened.escrowId],
    });
    withdraw({
      strategy,
      scenario,
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount: 0,
      deliveryVersion: 0,
      key: PAYER_KEY,
    });
    return;
  }

  const opened = openAndMaybeFund({
    strategy,
    scenario,
    escrow,
    artifactCount,
    lifecycleId,
    deliveryDeadline: chainNow() + 7 * 24 * 3600,
    reviewPeriod: scenario === "review-timeout" ? 60 : undefined,
    fund: true,
  });
  const submitted = submit({
    strategy,
    scenario,
    escrow,
    escrowId: opened.escrowId,
    lifecycleId,
    artifactCount,
    deliveryVersion: 1,
  });

  if (scenario === "revision-accept") {
    act({
      strategy,
      scenario,
      phase: "request_revision",
      contractFunction: "requestRevision",
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount,
      deliveryVersion: 1,
      key: PAYER_KEY,
      signature: "requestRevision(uint256,bytes32)",
      args: [opened.escrowId, keccak256Utf8(`${workloads.seed}:revision`)],
    });
    submit({
      strategy,
      scenario,
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount,
      deliveryVersion: 2,
    });
  }

  if (scenario === "accept" || scenario === "revision-accept") {
    const version = scenario === "revision-accept" ? 2 : 1;
    act({
      strategy,
      scenario,
      phase: "accept",
      contractFunction: "acceptDelivery",
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount,
      deliveryVersion: version,
      key: PAYER_KEY,
      signature: "acceptDelivery(uint256)",
      args: [opened.escrowId],
    });
    withdraw({
      strategy,
      scenario,
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount,
      deliveryVersion: version,
      key: PROVIDER_KEY,
    });
    return;
  }

  if (scenario === "review-timeout") {
    if (!submitted) return;
    warpTo(txTimestamp(submitted) + 60 + 1);
    act({
      strategy,
      scenario,
      phase: "settle",
      contractFunction: "claimReviewTimeout",
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount,
      deliveryVersion: 1,
      key: PROVIDER_KEY,
      signature: "claimReviewTimeout(uint256)",
      args: [opened.escrowId],
    });
    withdraw({
      strategy,
      scenario,
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount,
      deliveryVersion: 1,
      key: PROVIDER_KEY,
    });
    return;
  }

  const bps = scenario === "dispute-refund" ? 0 : scenario === "dispute-payment" ? 10000 : 5000;
  act({
    strategy,
    scenario,
    phase: "dispute",
    contractFunction: "openDispute",
    escrow,
    escrowId: opened.escrowId,
    lifecycleId,
    artifactCount,
    deliveryVersion: 1,
    key: PAYER_KEY,
    signature: "openDispute(uint256,bytes32)",
    args: [opened.escrowId, keccak256Utf8(`${workloads.seed}:dispute:${scenario}`)],
  });
  act({
    strategy,
    scenario,
    phase: "settle",
    contractFunction: "resolveDispute",
    escrow,
    escrowId: opened.escrowId,
    lifecycleId,
    artifactCount,
    deliveryVersion: 1,
    key: ARBITRATOR_KEY,
    signature: "resolveDispute(uint256,uint256)",
    args: [opened.escrowId, String(bps)],
  });
  const payees = bps === 0 ? [PAYER_KEY] : bps === 10000 ? [PROVIDER_KEY] : [PROVIDER_KEY, PAYER_KEY];
  for (const key of payees) {
    withdraw({
      strategy,
      scenario,
      escrow,
      escrowId: opened.escrowId,
      lifecycleId,
      artifactCount,
      deliveryVersion: 1,
      key,
    });
  }
}

function deploy(): Record<Strategy, string> {
  process.env.PRIVATE_KEY = PAYER_KEY;
  process.env.PAYER_ADDRESS = addressOf(PAYER_KEY);
  process.env.MINT_AMOUNT = "1000000000000";
  const forged = spawnSync(
    "forge",
    ["script", "script/Deploy.s.sol:Deploy", "--rpc-url", RPC, "--private-key", PAYER_KEY, "--broadcast", "-vv"],
    { encoding: "utf8", cwd: CONTRACTS },
  );
  const output = `${forged.stdout ?? ""}\n${forged.stderr ?? ""}`;
  if (forged.status !== 0) throw new Error(output.slice(-4000));
  const pick = (label: string) => {
    const line = output.split("\n").find((entry) => entry.includes(label));
    const match = line?.match(/0x[0-9a-fA-F]{40}/);
    if (!match) throw new Error(`Deploy output missing ${label}`);
    return match[0];
  };
  return {
    "individual-hash": pick("IndividualHashEscrow"),
    "manifest-hash": pick("ManifestHashEscrow"),
    "merkle-root": pick("MerkleRootEscrow"),
  };
}

function writeDeployment(contracts: Record<Strategy, string>, token: string) {
  const broadcastPath = join(CONTRACTS, "broadcast/Deploy.s.sol/31337/run-latest.json");
  const broadcast = JSON.parse(readFileSync(broadcastPath, "utf8")) as {
    transactions: Array<{ hash: string; transactionType?: string; contractName?: string; function?: string | null }>;
    receipts: Array<{ transactionHash: string; gasUsed: string | number; status: string }>;
  };
  const txs = new Map(broadcast.transactions.map((tx) => [tx.hash, tx]));
  const lines = [
    "run_id,git_commit,dirty_flag,transaction_type,contract_name,contract_function,address,gas_used,bytecode_bytes,tx_success,tx_hash",
  ];
  for (const receipt of broadcast.receipts) {
    const tx = txs.get(receipt.transactionHash);
    const name = tx?.contractName || "setup";
    const kind = tx?.transactionType || "";
    const address =
      name === "IndividualHashEscrow"
        ? contracts["individual-hash"]
        : name === "ManifestHashEscrow"
          ? contracts["manifest-hash"]
          : name === "MerkleRootEscrow"
            ? contracts["merkle-root"]
            : name === "MockUSDC"
              ? token
              : "";
    const created = kind === "CREATE";
    const bytecode = created && address ? numeric(tool("cast", ["codesize", address, "--rpc-url", RPC])) : "";
    const success = receipt.status === "0x1" || receipt.status === "1";
    lines.push(
      [
        runId,
        gitCommit,
        String(dirty),
        kind,
        name,
        tx?.function ?? "",
        created ? address : "",
        numeric(receipt.gasUsed),
        bytecode,
        String(success),
        receipt.transactionHash,
      ]
        .map((value) => csvCell(value))
        .join(","),
    );
  }
  const path = join(ROOT, "experiments/results/raw", `${runId}-deployment.csv`);
  writeFileSync(path, `${lines.join("\n")}\n`);
  console.log(`Wrote ${path}`);
}

function csvCell(value: string | number | boolean | null): string {
  if (value === null) return "";
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function foundryValue(key: string): string {
  const text = readFileSync(join(CONTRACTS, "foundry.toml"), "utf8");
  const match = text.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "m"));
  return match?.[1]?.trim().replaceAll('"', "") ?? "unknown";
}

function writeMetadata(blockGasLimit: string) {
  const cpu = cpus();
  const meminfo = readFileSync("/proc/meminfo", "utf8");
  const memTotal = meminfo.match(/^MemTotal:\s+(\d+)/m)?.[1] ?? "unknown";
  const oz = JSON.parse(readFileSync(join(CONTRACTS, "lib/openzeppelin-contracts/package.json"), "utf8")) as { version: string };
  const evidencePkg = JSON.parse(readFileSync(join(ROOT, "packages/evidence/package.json"), "utf8")) as {
    dependencies: Record<string, string>;
  };
  const document = {
    runId,
    generatorVersion: workloads.generatorVersion,
    command: `pnpm experiment:cost:${SUITE}`,
    createdAt: new Date().toISOString(),
    gitCommit,
    dirty,
    seed: workloads.seed,
    solidity: foundryValue("solc"),
    optimizer: foundryValue("optimizer"),
    optimizerRuns: foundryValue("optimizer_runs"),
    viaIr: foundryValue("via_ir"),
    evm: foundryValue("evm_version"),
    forge: tool("forge", ["--version"]).split("\n")[0],
    anvil: tool("anvil", ["--version"]).split("\n")[0],
    cast: tool("cast", ["--version"]).split("\n")[0],
    openzeppelin: oz.version,
    merkleTree: evidencePkg.dependencies["@openzeppelin/merkle-tree"],
    node: process.version,
    python: tool("python3", ["--version"]),
    os: `${platform()} ${release()} ${arch()}`,
    cpu: `${cpu[0]?.model ?? "unknown"} x${cpu.length}`,
    ramKiB: memTotal,
    chainId: CHAIN_ID,
    blockGasLimit,
    rpc: RPC,
    artifactBytes: workloads.artifactBytes,
    evidenceType: workloads.evidenceType,
    suite,
    coldStart:
      "Each strategy scenario reverts to the post-deploy snapshot before its first transaction. Deployment gas is in the sibling deployment CSV and is not included in lifecycle totals.",
    authoritativeGas: "gas_used is the mined transaction receipt gasUsed. evidence_storage_slots_written counts escrow storage slots that changed from zero to non-zero during submitDelivery, from debug_traceTransaction prestateTracer diffMode. Other functions record 0.",
    guaranteesNote:
      "individual-hash stores each leaf. manifest-hash does not prove on-chain item inclusion. merkle-root proves inclusion and does not authenticate declaredItemCount.",
  };
  const path = join(ROOT, "experiments/results/raw", `${runId}-metadata.json`);
  writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`);
  console.log(`Wrote ${path}`);
}

function checkFairness() {
  const byScenario = new Map<string, string[]>();
  for (const row of rows) {
    const key = `${row.scenario}|${row.artifact_count}`;
    const seq = byScenario.get(key) ?? [];
    if (!seq.includes(row.strategy)) seq.push(row.strategy);
    byScenario.set(key, seq);
    const phases = rows.filter((item) => item.lifecycle_id === row.lifecycle_id).map((item) => item.function_name);
    const sibling = rows.find(
      (item) =>
        item.scenario === row.scenario &&
        item.artifact_count === row.artifact_count &&
        item.strategy !== row.strategy &&
        item.function_name === "create",
    );
    if (!sibling) continue;
    const other = rows.filter((item) => item.lifecycle_id === sibling.lifecycle_id).map((item) => item.function_name);
    if (phases.join() !== other.join()) {
      throw new Error(`Lifecycle phase sequence differs for ${key}: ${phases.join()} vs ${other.join()}`);
    }
  }
  for (const row of rows.filter((item) => item.function_name === "submit" && item.tx_success)) {
    const slots = row.evidence_storage_slots_written ?? 0;
    const minimum = row.strategy === "individual-hash" ? row.artifact_count : 1;
    if (slots < minimum) {
      throw new Error(
        `submit ${row.strategy} n=${row.artifact_count} wrote ${slots} new storage slots, below ${minimum}. Trace may be wrong.`,
      );
    }
  }
}

function writeRaw(): string {
  const header = [
    "run_id",
    "git_commit",
    "dirty_flag",
    "strategy",
    "scenario",
    "function_name",
    "contract_function",
    "artifact_count",
    "delivery_version",
    "gas_used",
    "calldata_bytes",
    "calldata_zero_bytes",
    "calldata_nonzero_bytes",
    "evidence_storage_slots_written",
    "tx_success",
    "revert_reason",
    "tx_hash",
    "escrow_id",
    "lifecycle_id",
    "artifact_bytes",
    "evidence_type",
  ];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(header.map((key) => csvCell(row[key as keyof CostRow])).join(","));
  }
  const path = join(ROOT, "experiments/results/raw", `${runId}.csv`);
  writeFileSync(path, `${lines.join("\n")}\n`);
  console.log(`Wrote ${path}`);
  return path;
}

async function waitForChain() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = spawnSync("cast", ["chain-id", "--rpc-url", RPC], { encoding: "utf8" });
    if (result.status === 0 && result.stdout.trim().startsWith("31337")) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Anvil did not answer on ${RPC}`);
}

let anvil: ChildProcess | undefined;

async function main() {
  gitCommit = tool("git", ["-C", ROOT, "rev-parse", "HEAD"]);
  dirty = tool("git", ["-C", ROOT, "status", "--porcelain"]).length > 0;
  runId = `cost-${SUITE}-${Date.now()}`;
  anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", "8549", "--chain-id", String(CHAIN_ID), "--silent"], {
    stdio: "ignore",
  });
  await waitForChain();
  const blockGasLimit = tool("cast", ["block", "latest", "--rpc-url", RPC, "--field", "gasLimit"]).split(/\s+/)[0] ?? "";
  const contracts = deploy();
  const token = tool("cast", ["call", contracts["individual-hash"], "token()(address)", "--rpc-url", RPC]).split(/\s+/)[0] ?? "";
  writeDeployment(contracts, token);
  snapshotId = freshSnapshot();
  const strategies = Object.entries(contracts) as Array<[Strategy, string]>;
  for (const scenario of suite.onceScenarios) {
    for (const [strategy, escrow] of strategies) runScenario(strategy, escrow, scenario, 0);
  }
  for (const count of suite.artifactCounts) {
    for (const scenario of suite.countedScenarios) {
      for (const [strategy, escrow] of strategies) runScenario(strategy, escrow, scenario, count);
    }
  }
  const rawPath = writeRaw();
  writeMetadata(blockGasLimit);
  checkFairness();
  const summary = spawnSync("python3", [join(ROOT, "experiments/analysis/lifecycle_totals.py"), rawPath], {
    encoding: "utf8",
  });
  process.stdout.write(summary.stdout ?? "");
  process.stderr.write(summary.stderr ?? "");
  if (summary.status !== 0) throw new Error("lifecycle total script failed");
  const failed = rows.filter((row) => !row.tx_success).length;
  console.log(`${rows.length} transactions, ${failed} failed, suite ${SUITE}, run ${runId}`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => {
    anvil?.kill("SIGTERM");
  });
