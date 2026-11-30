/**
 * Verification, correctness, and artifact-size measurements.
 * Does not write experiments/results/latest.json and does not modify cost-runner output.
 * On-chain verification is eth_call / debug_traceCall. Those functions are view, so this
 * runner does not invent an on-chain verification transaction. Trace gas is one observation
 * per call, not a repeated sample. Off-chain timings keep every warmup and measured trial.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { cpus, arch, platform, release } from "node:os";
import { performance } from "node:perf_hooks";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  EVIDENCE_TYPE_LABELS,
  EvidenceStatus,
  OffchainStatus,
  buildDeliveryTree,
  buildExport,
  buildManifest,
  canonicalizeManifest,
  hashEvidenceLeaf,
  hashFileBytes,
  hashManifest,
  hashUrlReference,
  keccak256Utf8,
  manifestToLeafFields,
  verifyExportLeaf,
  verifyLeafProof,
  verifyManifestCommitment,
} from "../../packages/evidence/src/index.ts";
import type { EvidenceExport, EvidenceExportLeaf, Hex, Manifest } from "../../packages/shared/src/index.ts";

const suiteArg = process.argv[2];
if (suiteArg !== "smoke" && suiteArg !== "full") {
  throw new Error("Usage: research-runner.ts smoke|full");
}
const SUITE = suiteArg;
const RPC = "http://127.0.0.1:8550";
const CHAIN_ID = 31337;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CONTRACTS = join(ROOT, "packages/contracts");
const RAW = join(ROOT, "experiments/results/raw");
const PAYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PROVIDER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const ARBITRATOR_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const STRANGER_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
const STATUS_NAMES = ["Valid", "UnknownEscrow", "WrongSchema", "WrongChain", "WrongContract", "WrongEscrow", "UnknownDelivery", "NotMember"];
const STATE_NAMES = ["None", "Created", "Funded", "Delivered", "RevisionRequested", "Disputed", "Settled", "Cancelled"];
const LEAF_FIELDS = "(uint16,uint256,address,uint256,uint32,uint32,bytes32,bytes32,bytes32)";

type Strategy = "individual-hash" | "manifest-hash" | "merkle-root";
type Mix = "all-file" | "all-reference" | "half";
type Class = "valid" | "invalid" | "unknown" | "not_verifiable";
type Artifact = { kind: "file"; bytes: Uint8Array } | { kind: "reference"; url: string };

type Workloads = {
  generatorVersion: string;
  seed: string;
  amountBaseUnits: string;
  reviewPeriodSeconds: number;
  revisionWindowSeconds: number;
  suites: Record<
    string,
    {
      artifactCounts: number[];
      sizeCounts: number[];
      artifactSizes: number[];
      mixes: Mix[];
      warmupTrials: number;
      measuredTrials: number;
    }
  >;
};

type Tx = {
  phase: string;
  contractFunction: string;
  gasUsed: number | null;
  calldataBytes: number;
  calldataZero: number;
  calldataNonzero: number;
  slots: number | null;
  status: "1" | "0";
  hash: string;
  revertReason: string;
};

type VerificationRow = {
  run_id: string;
  git_commit: string;
  dirty_flag: boolean;
  strategy: Strategy;
  artifact_count: number;
  artifact_bytes: number;
  evidence_mix: Mix;
  delivery_version: number;
  items_verified: number;
  item_index: string;
  verification_mode: "offchain" | "onchain_call";
  tamper_type: string;
  availability_state: string;
  expected_class: Class;
  result: string;
  actual_class: Class;
  integrity_verdict: Class;
  availability_verdict: Class;
  false_accept: boolean;
  false_reject: boolean;
  class_match: boolean;
  proof_bytes: string;
  proof_depth: string;
  manifest_bytes: string;
  verification_gas: string;
  dataset: string;
  note: string;
};

type SampleRow = {
  run_id: string;
  git_commit: string;
  dirty_flag: boolean;
  strategy: string;
  artifact_count: number;
  artifact_bytes: number;
  evidence_mix: Mix;
  items_verified: number;
  operation: string;
  case_name: string;
  trial_index: number;
  phase: "warmup" | "trial";
  elapsed_ms: string;
};

type CorrectnessRow = {
  run_id: string;
  git_commit: string;
  dirty_flag: boolean;
  scenario_id: string;
  category: string;
  strategy: Strategy;
  artifact_count: number;
  expected_final_state: string;
  actual_final_state: string;
  expected_payer_amount: string;
  actual_payer_amount: string;
  expected_provider_amount: string;
  actual_provider_amount: string;
  action_attempted: string;
  actor_role: string;
  rejected_as_expected: boolean;
  invariant_checked: string;
  invariant_held: boolean;
  pass: boolean;
  failure_reason: string;
  tamper_type: string;
  availability_state: string;
  integrity_verdict: string;
  availability_verdict: string;
  false_accept: boolean;
  false_reject: boolean;
};

type SizeRow = {
  run_id: string;
  git_commit: string;
  dirty_flag: boolean;
  strategy: Strategy;
  scenario: string;
  function_name: string;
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
  evidence_mix: Mix;
};

const workloads = JSON.parse(readFileSync(join(ROOT, "experiments/scenarios/research-workloads.json"), "utf8")) as Workloads;
const suite = workloads.suites[SUITE];
if (!suite) throw new Error(`Unknown suite ${SUITE}`);
const AMOUNT = BigInt(workloads.amountBaseUnits);

const verificationRows: VerificationRow[] = [];
const sampleRows: SampleRow[] = [];
const correctnessRows: CorrectnessRow[] = [];
const sizeRows: SizeRow[] = [];
let runId = "";
let gitCommit = "";
let dirty = false;
let snapshotId = "";
let sink = 0;
let payerAddress = "";
let providerAddress = "";
let arbitratorAddress = "";
let strangerAddress = "";

function tool(bin: string, args: string[], cwd?: string): string {
  const result = spawnSync(bin, args, { encoding: "utf8", cwd });
  if (result.status !== 0) throw new Error(`${bin} ${args.join(" ")}\n${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function numeric(value: string | number | undefined): number {
  if (typeof value === "number") return value;
  if (!value) throw new Error("missing number");
  return value.startsWith("0x") ? Number(BigInt(value)) : Number(value);
}

function firstToken(output: string): string {
  const line = output.split("\n").map((entry) => entry.trim()).find(Boolean) ?? "";
  return line.split(/\s+/)[0] ?? "";
}

function addressOf(key: string): string {
  return tool("cast", ["wallet", "address", "--private-key", key]);
}

function call(to: string, signature: string, args: string[]): string {
  return firstToken(tool("cast", ["call", to, signature, ...args, "--rpc-url", RPC]));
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

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function writeCsv(path: string, header: string[], records: Array<Record<string, string | number | boolean | null>>): void {
  const lines = [header.join(",")];
  for (const record of records) lines.push(header.map((key) => csvCell(record[key])).join(","));
  writeFileSync(path, `${lines.join("\n")}\n`);
  console.log(`Wrote ${path}`);
}

function kPlan(count: number): number[] {
  const values = new Set<number>([1]);
  const several = Math.min(3, count);
  if (several !== 1) values.add(several);
  if (count > 1) values.add(count);
  return [...values].sort((left, right) => left - right);
}

function freshSnapshot(): string {
  return tool("cast", ["rpc", "evm_snapshot", "--rpc-url", RPC]).replaceAll('"', "");
}

function resetToDeploy(): void {
  const reverted = tool("cast", ["rpc", "evm_revert", snapshotId, "--rpc-url", RPC]).replaceAll('"', "");
  if (reverted !== "true") throw new Error(`Anvil snapshot revert failed: ${reverted}`);
  snapshotId = freshSnapshot();
}

function chainNow(): number {
  return Number(firstToken(tool("cast", ["block", "latest", "--rpc-url", RPC, "--field", "timestamp"])));
}

function txTimestamp(hash: string): number {
  const block = firstToken(tool("cast", ["receipt", hash, "blockNumber", "--rpc-url", RPC]));
  return Number(firstToken(tool("cast", ["block", block, "--rpc-url", RPC, "--field", "timestamp"])));
}

function warpTo(timestamp: number): void {
  tool("cast", ["rpc", "anvil_setNextBlockTimestamp", String(timestamp), "--rpc-url", RPC]);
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

function transact(input: {
  key: string;
  to: string;
  signature: string;
  args: string[];
  phase: string;
  contractFunction: string;
  allowRevert?: boolean;
  traceSlots?: boolean;
}): Tx {
  const planned = splitCalldata(tool("cast", ["calldata", input.signature, ...input.args]));
  const command = ["send", "--json", "--rpc-url", RPC, "--private-key", input.key];
  if (input.allowRevert) command.push("--gas-limit", "1000000");
  command.push(input.to, input.signature, ...input.args);
  const result = spawnSync("cast", command, { encoding: "utf8" });
  const start = result.stdout.indexOf("{");
  if (start < 0) {
    return {
      phase: input.phase,
      contractFunction: input.contractFunction,
      gasUsed: null,
      calldataBytes: planned.total,
      calldataZero: planned.zero,
      calldataNonzero: planned.nonzero,
      slots: null,
      status: "0",
      hash: "",
      revertReason: (result.stderr || result.stdout || "send failed").slice(0, 500),
    };
  }
  const receipt = JSON.parse(result.stdout.slice(start)) as { transactionHash?: string; gasUsed?: string | number; status?: string };
  const success = receipt.status === "1" || receipt.status === "0x1";
  const hash = receipt.transactionHash ?? "";
  let inputHex = "";
  let slots: number | null = null;
  if (hash) {
    inputHex = tool("cast", ["tx", hash, "input", "--rpc-url", RPC]);
    if (input.traceSlots && success) slots = evidenceSlotsWritten(hash, input.to);
  }
  const bytes = inputHex ? splitCalldata(inputHex) : planned;
  return {
    phase: input.phase,
    contractFunction: input.contractFunction,
    gasUsed: receipt.gasUsed === undefined ? null : numeric(receipt.gasUsed),
    calldataBytes: bytes.total,
    calldataZero: bytes.zero,
    calldataNonzero: bytes.nonzero,
    slots,
    status: success ? "1" : "0",
    hash,
    revertReason: success ? "" : "status 0",
  };
}

function pushSize(input: {
  strategy: Strategy;
  escrowId: string;
  lifecycleId: string;
  count: number;
  size: number;
  mix: Mix;
  version: number;
  evidenceType: string;
  tx: Tx;
}): void {
  sizeRows.push({
    run_id: runId,
    git_commit: gitCommit,
    dirty_flag: dirty,
    strategy: input.strategy,
    scenario: "size-sweep",
    function_name: input.tx.phase,
    contract_function: input.tx.contractFunction,
    artifact_count: input.count,
    delivery_version: input.version,
    gas_used: input.tx.gasUsed,
    calldata_bytes: input.tx.calldataBytes,
    calldata_zero_bytes: input.tx.calldataZero,
    calldata_nonzero_bytes: input.tx.calldataNonzero,
    evidence_storage_slots_written: input.tx.slots,
    tx_success: input.tx.status === "1",
    revert_reason: input.tx.revertReason,
    tx_hash: input.tx.hash,
    escrow_id: input.escrowId,
    lifecycle_id: input.lifecycleId,
    artifact_bytes: input.size,
    evidence_type: input.evidenceType,
    evidence_mix: input.mix,
  });
}

function storageKey(index: number): string {
  return `cost${workloads.seed}${index}`.replace(/[^a-z0-9]/gi, "").slice(0, 32);
}

function fileBytes(index: number, size: number): Uint8Array {
  if (size === 32) return Uint8Array.from(Buffer.from(keccak256Utf8(`${workloads.seed}:file:${index}`).slice(2), "hex"));
  const out = new Uint8Array(size);
  let counter = 0;
  let block = Buffer.from(keccak256Utf8(`${workloads.seed}:bytes:${size}:${index}:0`).slice(2), "hex");
  for (let offset = 0; offset < size; offset += 1) {
    if (offset % 32 === 0 && offset > 0) {
      counter += 1;
      block = Buffer.from(keccak256Utf8(`${workloads.seed}:bytes:${size}:${index}:${counter}`).slice(2), "hex");
    }
    out[offset] = block[offset % 32]!;
  }
  return out;
}

function referenceUrl(index: number): string {
  return `https://example.invalid/evidencebound/${workloads.seed}/${index}`;
}

const artifactCache = new Map<string, Artifact[]>();

function artifactsFor(count: number, size: number, mix: Mix): Artifact[] {
  const key = `${count}:${size}:${mix}`;
  const cached = artifactCache.get(key);
  if (cached) return cached;
  const artifacts: Artifact[] = [];
  for (let index = 0; index < count; index += 1) {
    const asFile = mix === "all-file" || (mix === "half" && index % 2 === 0);
    artifacts.push(asFile ? { kind: "file", bytes: fileBytes(index, size) } : { kind: "reference", url: referenceUrl(index) });
  }
  artifactCache.set(key, artifacts);
  return artifacts;
}

function contentHashOf(artifact: Artifact): Hex {
  return artifact.kind === "file" ? hashFileBytes(artifact.bytes) : hashUrlReference(artifact.url);
}

function evidenceTypeOf(artifact: Artifact): string {
  return artifact.kind === "file" ? EVIDENCE_TYPE_LABELS.file : EVIDENCE_TYPE_LABELS.urlReference;
}

function buildDelivery(contract: string, escrowId: number, artifacts: Artifact[], version: number): EvidenceExport {
  const manifest = buildManifest({
    chainId: CHAIN_ID,
    escrowContract: contract,
    escrowId,
    deliveryVersion: version,
    items: artifacts.map((artifact, index) => ({
      index,
      evidenceType: evidenceTypeOf(artifact),
      contentHash: contentHashOf(artifact),
      salt: keccak256Utf8(`${workloads.seed}:salt:${index}`),
      byteLength: artifact.kind === "file" ? artifact.bytes.byteLength : artifact.url.length,
      storageKey: storageKey(index),
    })),
  });
  return buildExport(manifest);
}

function mixLabel(mix: Mix, artifacts: Artifact[]): string {
  if (mix === "half") return "mixed";
  return evidenceTypeOf(artifacts[0]!);
}

function artifactInput(artifact: Artifact | "missing"): { bytes?: Uint8Array; url?: string } {
  if (artifact === "missing") return {};
  return artifact.kind === "file" ? { bytes: artifact.bytes } : { url: artifact.url };
}

function tamperedInput(artifact: Artifact): { bytes?: Uint8Array; url?: string } {
  if (artifact.kind === "reference") return { url: `${artifact.url}/tampered` };
  const bytes = new Uint8Array(artifact.bytes);
  bytes[bytes.length - 1] ^= 0xff;
  return { bytes };
}

function libraryVerdict(status: unknown): { result: string; actualClass: Class } {
  if (status === EvidenceStatus.Valid) return { result: "Valid", actualClass: "valid" };
  if (status === OffchainStatus.MissingArtifact) return { result: "MissingArtifact", actualClass: "unknown" };
  if (status === OffchainStatus.ManifestMissing || status === OffchainStatus.ChainCommitmentUnavailable) {
    return { result: String(status), actualClass: "not_verifiable" };
  }
  if (typeof status === "string") return { result: status, actualClass: "invalid" };
  const name = STATUS_NAMES[Number(status)] ?? String(status);
  return { result: name, actualClass: name === "Valid" ? "valid" : "invalid" };
}

function chainVerdict(raw: string): { result: string; actualClass: Class } {
  const name = STATUS_NAMES[Number(raw)] ?? raw;
  return { result: name, actualClass: name === "Valid" ? "valid" : "invalid" };
}

function leafTuple(
  leaf: EvidenceExportLeaf,
  patch?: { escrowId?: string; deliveryVersion?: number; contentHash?: string; chainId?: string; escrowContract?: string },
): string {
  const fields = leaf.fields;
  return `(${fields.schemaVersion},${patch?.chainId ?? fields.chainId},${patch?.escrowContract ?? fields.escrowContract},${patch?.escrowId ?? fields.escrowId},${patch?.deliveryVersion ?? fields.deliveryVersion},${fields.itemIndex},${fields.evidenceType},${patch?.contentHash ?? fields.contentHash},${fields.salt})`;
}

function proofBytes(proof: Hex[]): number {
  return proof.reduce((sum, part) => sum + (part.length - 2) / 2, 0);
}

function recordVerification(input: {
  strategy: Strategy;
  count: number;
  size: number;
  mix: Mix;
  version: number;
  itemsVerified: number;
  itemIndex: string;
  mode: "offchain" | "onchain_call";
  tamper: string;
  availability: string;
  expected: Class;
  result: string;
  actual: Class;
  integrity: Class;
  availabilityVerdict: Class;
  proofBytes: number | null;
  proofDepth: number | null;
  manifestBytes: number | null;
  gas: number | null;
  dataset?: string;
  note: string;
  callExpected: boolean;
}): void {
  const falseAccept = input.actual === "valid" && input.expected !== "valid";
  const falseReject = input.actual === "invalid" && input.expected === "valid";
  const classMatch = input.actual === input.expected && !(input.callExpected && input.gas === null);
  verificationRows.push({
    run_id: runId,
    git_commit: gitCommit,
    dirty_flag: dirty,
    strategy: input.strategy,
    artifact_count: input.count,
    artifact_bytes: input.size,
    evidence_mix: input.mix,
    delivery_version: input.version,
    items_verified: input.itemsVerified,
    item_index: input.itemIndex,
    verification_mode: input.mode,
    tamper_type: input.tamper,
    availability_state: input.availability,
    expected_class: input.expected,
    result: input.result,
    actual_class: input.actual,
    integrity_verdict: input.integrity,
    availability_verdict: input.availabilityVerdict,
    false_accept: falseAccept,
    false_reject: falseReject,
    class_match: classMatch,
    proof_bytes: input.proofBytes === null ? "" : String(input.proofBytes),
    proof_depth: input.proofDepth === null ? "" : String(input.proofDepth),
    manifest_bytes: input.manifestBytes === null ? "" : String(input.manifestBytes),
    verification_gas: input.gas === null ? "" : String(input.gas),
    dataset: input.dataset ?? "canonical",
    note: input.note,
  });
}

function bindingFor(contract: string, escrowId: string, version: number) {
  return { chainId: CHAIN_ID, escrowContract: contract, escrowId, currentDeliveryVersion: version };
}

function manifestBytesOf(manifest: Manifest): number {
  return Buffer.byteLength(canonicalizeManifest(manifest));
}

function timeSeries(input: {
  strategy: string;
  count: number;
  size: number;
  mix: Mix;
  itemsVerified: number;
  operation: string;
  caseName: string;
  work: () => void;
}): void {
  const rounds = [
    ...Array.from({ length: suite.warmupTrials }, (_, trial) => ({ phase: "warmup" as const, trial })),
    ...Array.from({ length: suite.measuredTrials }, (_, trial) => ({ phase: "trial" as const, trial })),
  ];
  for (const round of rounds) {
    const started = performance.now();
    input.work();
    const elapsed = performance.now() - started;
    sampleRows.push({
      run_id: runId,
      git_commit: gitCommit,
      dirty_flag: dirty,
      strategy: input.strategy,
      artifact_count: input.count,
      artifact_bytes: input.size,
      evidence_mix: input.mix,
      items_verified: input.itemsVerified,
      operation: input.operation,
      case_name: input.caseName,
      trial_index: round.trial,
      phase: round.phase,
      elapsed_ms: elapsed.toFixed(4),
    });
  }
}

function traceCall(to: string, signature: string, args: string[]): { decoded: string; gas: number | null } {
  const decoded = call(to, signature, args);
  const traced = spawnSync("cast", ["call", "--debug-trace-call", "--rpc-url", RPC, to, signature, ...args], { encoding: "utf8" });
  const match = `${traced.stdout ?? ""}\n${traced.stderr ?? ""}`.match(/Gas used:\s*(\d+)/);
  return { decoded, gas: match ? Number(match[1]) : null };
}

function openFunded(input: {
  escrow: string;
  strategy: Strategy;
  count: number;
  size: number;
  mix: Mix;
  evidenceType: string;
  lifecycleId: string;
  deadline: number;
  reviewPeriod?: number;
  record?: boolean;
}): { escrowId: string } {
  const agreement = keccak256Utf8(`${workloads.seed}:agreement:${input.lifecycleId}`);
  const template = keccak256Utf8("website-milestone-v1");
  const common = {
    strategy: input.strategy,
    escrowId: "",
    lifecycleId: input.lifecycleId,
    count: input.count,
    size: input.size,
    mix: input.mix,
    evidenceType: input.evidenceType,
  };
  const created = transact({
    key: PAYER_KEY,
    to: input.escrow,
    signature: "createEscrow(address,address,uint256,uint64,uint64,uint64,bytes32,bytes32)",
    args: [
      providerAddress,
      arbitratorAddress,
      workloads.amountBaseUnits,
      String(input.deadline),
      String(input.reviewPeriod ?? workloads.reviewPeriodSeconds),
      String(workloads.revisionWindowSeconds),
      agreement,
      template,
    ],
    phase: "create",
    contractFunction: "createEscrow",
  });
  if (created.status !== "1") throw new Error(`createEscrow failed: ${created.revertReason}`);
  const escrowId = String(Number(call(input.escrow, "nextEscrowId()(uint256)", [])) - 1);
  if (input.record) pushSize({ ...common, escrowId, version: 0, tx: created });
  const approved = transact({
    key: PROVIDER_KEY,
    to: input.escrow,
    signature: "approveAgreement(uint256,bytes32)",
    args: [escrowId, agreement],
    phase: "approve",
    contractFunction: "approveAgreement",
  });
  if (approved.status !== "1") throw new Error(`approveAgreement failed: ${approved.revertReason}`);
  if (input.record) pushSize({ ...common, escrowId, version: 0, tx: approved });
  const token = call(input.escrow, "token()(address)", []);
  const allowance = transact({
    key: PAYER_KEY,
    to: token,
    signature: "approve(address,uint256)",
    args: [input.escrow, workloads.amountBaseUnits],
    phase: "approve",
    contractFunction: "token.approve",
  });
  if (allowance.status !== "1") throw new Error(`token.approve failed: ${allowance.revertReason}`);
  if (input.record) pushSize({ ...common, escrowId, version: 0, tx: allowance });
  const funded = transact({
    key: PAYER_KEY,
    to: input.escrow,
    signature: "fund(uint256)",
    args: [escrowId],
    phase: "fund",
    contractFunction: "fund",
  });
  if (funded.status !== "1") throw new Error(`fund failed: ${funded.revertReason}`);
  if (input.record) pushSize({ ...common, escrowId, version: 0, tx: funded });
  return { escrowId };
}

function submitDelivery(input: {
  strategy: Strategy;
  escrow: string;
  escrowId: string;
  evidence: EvidenceExport;
  count: number;
  size: number;
  mix: Mix;
  evidenceType: string;
  lifecycleId: string;
  version: number;
  record?: boolean;
}): Tx {
  const count = String(input.evidence.declaredItemCount);
  let signature = "";
  let args: string[] = [];
  if (input.strategy === "individual-hash") {
    signature = "submitDelivery(uint256,bytes32[])";
    args = [input.escrowId, `[${input.evidence.leaves.map((leaf) => leaf.leafHash).join(",")}]`];
  } else if (input.strategy === "manifest-hash") {
    signature = "submitDelivery(uint256,bytes32,uint32)";
    args = [input.escrowId, input.evidence.manifestHash, count];
  } else {
    signature = "submitDelivery(uint256,bytes32,uint32)";
    args = [input.escrowId, input.evidence.root, count];
  }
  const tx = transact({
    key: PROVIDER_KEY,
    to: input.escrow,
    signature,
    args,
    phase: "submit",
    contractFunction: "submitDelivery",
    traceSlots: true,
  });
  if (input.record) {
    pushSize({
      strategy: input.strategy,
      escrowId: input.escrowId,
      lifecycleId: input.lifecycleId,
      count: input.count,
      size: input.size,
      mix: input.mix,
      version: input.version,
      evidenceType: input.evidenceType,
      tx,
    });
  }
  if (tx.status !== "1") throw new Error(`submitDelivery failed for ${input.strategy}: ${tx.revertReason}`);
  return tx;
}

function stateName(escrow: string, escrowId: string): string {
  const raw = call(escrow, "stateOf(uint256)(uint8)", [escrowId]);
  if (STATE_NAMES.includes(raw)) return raw;
  return STATE_NAMES[Number(raw)] ?? raw;
}

function claimOf(escrow: string, escrowId: string, account: string): bigint {
  return BigInt(call(escrow, "claimable(uint256,address)(uint256)", [escrowId, account]));
}

function tokenBalance(token: string, account: string): bigint {
  return BigInt(call(token, "balanceOf(address)(uint256)", [account]));
}

function recordCorrectness(input: Omit<CorrectnessRow, "run_id" | "git_commit" | "dirty_flag" | "false_accept" | "false_reject"> & { pass: boolean }): void {
  correctnessRows.push({
    run_id: runId,
    git_commit: gitCommit,
    dirty_flag: dirty,
    false_accept: false,
    false_reject: false,
    ...input,
  });
}

function finishSettlement(input: {
  scenario: string;
  strategy: Strategy;
  escrow: string;
  token: string;
  escrowId: string;
  count: number;
  expectedState: string;
  expectedPayer: bigint;
  expectedProvider: bigint;
  action: string;
  actor: string;
  /** True when a transaction that this scenario needed did not have the required status. */
  lastRejected: boolean;
  /** True when the scenario's last action is supposed to revert. */
  expectRejection?: boolean;
  /** Claimable balances before withdrawal. Omitted when the scenario does not settle. */
  settlement?: { payer: bigint; provider: bigint };
  invariant: "conservation" | "unsettled" | "paid_once";
  paidDeltas: Array<{ account: string; expected: bigint; actual: bigint }>;
}): void {
  const actualPayer = input.settlement?.payer ?? claimOf(input.escrow, input.escrowId, payerAddress);
  const actualProvider = input.settlement?.provider ?? claimOf(input.escrow, input.escrowId, providerAddress);
  const actualState = stateName(input.escrow, input.escrowId);
  const reasons: string[] = [];
  if (actualState !== input.expectedState) reasons.push(`state ${actualState} != ${input.expectedState}`);
  if (actualPayer !== input.expectedPayer) reasons.push(`payer ${actualPayer} != ${input.expectedPayer}`);
  if (actualProvider !== input.expectedProvider) reasons.push(`provider ${actualProvider} != ${input.expectedProvider}`);
  if (input.lastRejected) reasons.push("required transaction had the wrong status");
  const sum = actualPayer + actualProvider;
  let invariantHeld = false;
  if (input.invariant === "conservation") invariantHeld = sum === AMOUNT;
  if (input.invariant === "unsettled") invariantHeld = sum === 0n;
  if (input.invariant === "paid_once") {
    const remaining = claimOf(input.escrow, input.escrowId, payerAddress) + claimOf(input.escrow, input.escrowId, providerAddress);
    invariantHeld = sum === AMOUNT && remaining === 0n && input.paidDeltas.every((delta) => delta.actual === delta.expected);
  }
  if (!invariantHeld) reasons.push(`invariant ${input.invariant} failed`);
  for (const delta of input.paidDeltas) {
    if (delta.actual !== delta.expected) reasons.push(`balance delta ${delta.actual} != ${delta.expected}`);
  }
  recordCorrectness({
    scenario_id: input.scenario,
    category: "lifecycle",
    strategy: input.strategy,
    artifact_count: input.count,
    expected_final_state: input.expectedState,
    actual_final_state: actualState,
    expected_payer_amount: input.expectedPayer.toString(),
    actual_payer_amount: actualPayer.toString(),
    expected_provider_amount: input.expectedProvider.toString(),
    actual_provider_amount: actualProvider.toString(),
    action_attempted: input.action,
    actor_role: input.actor,
    rejected_as_expected: input.expectRejection === true && !input.lastRejected,
    invariant_checked: input.invariant,
    invariant_held: invariantHeld,
    pass: reasons.length === 0,
    failure_reason: reasons.join("; "),
    tamper_type: "none",
    availability_state: "not_applicable",
    integrity_verdict: "",
    availability_verdict: "",
  });
}

function withdrawChecked(escrow: string, token: string, escrowId: string, key: string, account: string, expected: bigint): { tx: Tx; delta: bigint } {
  const before = tokenBalance(token, account);
  const tx = transact({
    key,
    to: escrow,
    signature: "withdraw(uint256)",
    args: [escrowId],
    phase: "withdraw",
    contractFunction: "withdraw",
  });
  const after = tokenBalance(token, account);
  return { tx, delta: after - before === expected ? after - before : after - before };
}

function amounts(bps: number): { payer: bigint; provider: bigint } {
  const provider = (AMOUNT * BigInt(bps)) / 10000n;
  return { provider, payer: AMOUNT - provider };
}

function runLifecycle(strategy: Strategy, escrow: string, token: string, scenario: string): void {
  resetToDeploy();
  const lifecycleId = `${strategy}|${scenario}|correctness`;
  const base = { escrow, strategy, count: scenario === "cancel-unfunded" || scenario === "invalid-transition" || scenario === "missed-delivery" ? 0 : 1, size: 32, mix: "all-file" as const, evidenceType: EVIDENCE_TYPE_LABELS.file, lifecycleId };
  if (scenario === "cancel-unfunded") {
    const agreement = keccak256Utf8(`${workloads.seed}:agreement:${lifecycleId}`);
    const created = transact({
      key: PAYER_KEY,
      to: escrow,
      signature: "createEscrow(address,address,uint256,uint64,uint64,uint64,bytes32,bytes32)",
      args: [providerAddress, arbitratorAddress, workloads.amountBaseUnits, String(chainNow() + 7 * 24 * 3600), String(workloads.reviewPeriodSeconds), String(workloads.revisionWindowSeconds), agreement, keccak256Utf8("website-milestone-v1")],
      phase: "create",
      contractFunction: "createEscrow",
    });
    const escrowId = String(Number(call(escrow, "nextEscrowId()(uint256)", [])) - 1);
    const approved = transact({ key: PROVIDER_KEY, to: escrow, signature: "approveAgreement(uint256,bytes32)", args: [escrowId, agreement], phase: "approve", contractFunction: "approveAgreement" });
    const cancelled = transact({ key: PAYER_KEY, to: escrow, signature: "cancelUnfunded(uint256)", args: [escrowId], phase: "cancel", contractFunction: "cancelUnfunded" });
    finishSettlement({
      scenario,
      strategy,
      escrow,
      token,
      escrowId,
      count: 0,
      expectedState: "Cancelled",
      expectedPayer: 0n,
      expectedProvider: 0n,
      action: "cancelUnfunded",
      actor: "payer",
      lastRejected: created.status !== "1" || approved.status !== "1" || cancelled.status !== "1",
      expectRejection: false,
      invariant: "unsettled",
      paidDeltas: [],
    });
    return;
  }

  if (scenario === "invalid-transition") {
    const deadline = chainNow() + 7 * 24 * 3600;
    const opened = openFunded({ ...base, deadline });
    const rejected = transact({ key: PAYER_KEY, to: escrow, signature: "acceptDelivery(uint256)", args: [opened.escrowId], phase: "accept", contractFunction: "acceptDelivery", allowRevert: true });
    finishSettlement({
      scenario,
      strategy,
      escrow,
      token,
      escrowId: opened.escrowId,
      count: 0,
      expectedState: "Funded",
      expectedPayer: 0n,
      expectedProvider: 0n,
      action: "acceptDelivery",
      actor: "payer",
      lastRejected: rejected.status !== "0",
      expectRejection: true,
      invariant: "unsettled",
      paidDeltas: [],
    });
    return;
  }

  if (scenario === "missed-delivery") {
    const deadline = chainNow() + 180;
    const opened = openFunded({ ...base, deadline });
    warpTo(deadline + 1);
    const settled = transact({ key: PAYER_KEY, to: escrow, signature: "claimMissedDeliveryRefund(uint256)", args: [opened.escrowId], phase: "settle", contractFunction: "claimMissedDeliveryRefund" });
    const payerClaim = claimOf(escrow, opened.escrowId, payerAddress);
    const providerClaim = claimOf(escrow, opened.escrowId, providerAddress);
    const paid = withdrawChecked(escrow, token, opened.escrowId, PAYER_KEY, payerAddress, payerClaim);
    finishSettlement({
      scenario,
      strategy,
      escrow,
      token,
      escrowId: opened.escrowId,
      count: 0,
      expectedState: "Settled",
      expectedPayer: AMOUNT,
      expectedProvider: 0n,
      settlement: { payer: payerClaim, provider: providerClaim },
      action: "claimMissedDeliveryRefund",
      actor: "payer",
      lastRejected: settled.status !== "1" || paid.tx.status !== "1",
      expectRejection: false,
      invariant: "paid_once",
      paidDeltas: [{ account: payerAddress, expected: AMOUNT, actual: paid.delta }],
    });
    return;
  }

  const review = scenario === "review-timeout" ? 60 : undefined;
  const opened = openFunded({ ...base, deadline: chainNow() + 7 * 24 * 3600, reviewPeriod: review });
  const evidence = buildDelivery(escrow, Number(opened.escrowId), artifactsFor(1, 32, "all-file"), 1);
  const submitted = submitDelivery({ ...base, escrowId: opened.escrowId, evidence, version: 1 });

  if (scenario === "unauthorized") {
    const rejected = transact({ key: STRANGER_KEY, to: escrow, signature: "acceptDelivery(uint256)", args: [opened.escrowId], phase: "accept", contractFunction: "acceptDelivery", allowRevert: true });
    finishSettlement({
      scenario,
      strategy,
      escrow,
      token,
      escrowId: opened.escrowId,
      count: 1,
      expectedState: "Delivered",
      expectedPayer: 0n,
      expectedProvider: 0n,
      action: "acceptDelivery",
      actor: "stranger",
      lastRejected: rejected.status !== "0",
      expectRejection: true,
      invariant: "unsettled",
      paidDeltas: [],
    });
    return;
  }

  if (scenario === "revision-accept") {
    const revision = transact({
      key: PAYER_KEY,
      to: escrow,
      signature: "requestRevision(uint256,bytes32)",
      args: [opened.escrowId, keccak256Utf8(`${workloads.seed}:revision`)],
      phase: "request_revision",
      contractFunction: "requestRevision",
    });
    const second = buildDelivery(escrow, Number(opened.escrowId), artifactsFor(1, 32, "all-file"), 2);
    const resubmitted = submitDelivery({ ...base, escrowId: opened.escrowId, evidence: second, version: 2 });
    const accepted = transact({ key: PAYER_KEY, to: escrow, signature: "acceptDelivery(uint256)", args: [opened.escrowId], phase: "accept", contractFunction: "acceptDelivery" });
    const payerClaim = claimOf(escrow, opened.escrowId, payerAddress);
    const providerClaim = claimOf(escrow, opened.escrowId, providerAddress);
    const paid = withdrawChecked(escrow, token, opened.escrowId, PROVIDER_KEY, providerAddress, providerClaim);
    finishSettlement({
      scenario,
      strategy,
      escrow,
      token,
      escrowId: opened.escrowId,
      count: 1,
      expectedState: "Settled",
      expectedPayer: 0n,
      expectedProvider: AMOUNT,
      settlement: { payer: payerClaim, provider: providerClaim },
      action: "acceptDelivery",
      actor: "payer",
      lastRejected: revision.status !== "1" || resubmitted.status !== "1" || accepted.status !== "1" || paid.tx.status !== "1",
      expectRejection: false,
      invariant: "paid_once",
      paidDeltas: [{ account: providerAddress, expected: AMOUNT, actual: paid.delta }],
    });
    return;
  }

  if (scenario === "accept" || scenario === "second-settlement" || scenario === "second-withdrawal") {
    const accepted = transact({ key: PAYER_KEY, to: escrow, signature: "acceptDelivery(uint256)", args: [opened.escrowId], phase: "accept", contractFunction: "acceptDelivery" });
    if (scenario === "second-settlement") {
      const again = transact({ key: PAYER_KEY, to: escrow, signature: "acceptDelivery(uint256)", args: [opened.escrowId], phase: "accept", contractFunction: "acceptDelivery", allowRevert: true });
      const expected = amounts(10000);
      finishSettlement({
        scenario,
        strategy,
        escrow,
        token,
        escrowId: opened.escrowId,
        count: 1,
        expectedState: "Settled",
        expectedPayer: expected.payer,
        expectedProvider: expected.provider,
        action: "acceptDelivery",
        actor: "payer",
        lastRejected: accepted.status !== "1" || again.status !== "0",
        expectRejection: true,
        invariant: "conservation",
        paidDeltas: [],
      });
      return;
    }
    const payerClaim = claimOf(escrow, opened.escrowId, payerAddress);
    const providerClaim = claimOf(escrow, opened.escrowId, providerAddress);
    const paid = withdrawChecked(escrow, token, opened.escrowId, PROVIDER_KEY, providerAddress, providerClaim);
    if (scenario === "second-withdrawal") {
      const again = transact({ key: PROVIDER_KEY, to: escrow, signature: "withdraw(uint256)", args: [opened.escrowId], phase: "withdraw", contractFunction: "withdraw", allowRevert: true });
      finishSettlement({
        scenario,
        strategy,
        escrow,
        token,
        escrowId: opened.escrowId,
        count: 1,
        expectedState: "Settled",
        expectedPayer: 0n,
        expectedProvider: AMOUNT,
        settlement: { payer: payerClaim, provider: providerClaim },
        action: "withdraw",
        actor: "provider",
        lastRejected: accepted.status !== "1" || paid.tx.status !== "1" || again.status !== "0",
        expectRejection: true,
        invariant: "paid_once",
        paidDeltas: [{ account: providerAddress, expected: AMOUNT, actual: paid.delta }],
      });
      return;
    }
    finishSettlement({
      scenario,
      strategy,
      escrow,
      token,
      escrowId: opened.escrowId,
      count: 1,
      expectedState: "Settled",
      expectedPayer: 0n,
      expectedProvider: AMOUNT,
      settlement: { payer: payerClaim, provider: providerClaim },
      action: "acceptDelivery",
      actor: "payer",
      lastRejected: accepted.status !== "1" || paid.tx.status !== "1",
      expectRejection: false,
      invariant: "paid_once",
      paidDeltas: [{ account: providerAddress, expected: AMOUNT, actual: paid.delta }],
    });
    return;
  }

  if (scenario === "review-timeout") {
    warpTo(txTimestamp(submitted.hash) + 61);
    const settled = transact({ key: PROVIDER_KEY, to: escrow, signature: "claimReviewTimeout(uint256)", args: [opened.escrowId], phase: "settle", contractFunction: "claimReviewTimeout" });
    const payerClaim = claimOf(escrow, opened.escrowId, payerAddress);
    const providerClaim = claimOf(escrow, opened.escrowId, providerAddress);
    const paid = withdrawChecked(escrow, token, opened.escrowId, PROVIDER_KEY, providerAddress, providerClaim);
    finishSettlement({
      scenario,
      strategy,
      escrow,
      token,
      escrowId: opened.escrowId,
      count: 1,
      expectedState: "Settled",
      expectedPayer: 0n,
      expectedProvider: AMOUNT,
      settlement: { payer: payerClaim, provider: providerClaim },
      action: "claimReviewTimeout",
      actor: "provider",
      lastRejected: settled.status !== "1" || paid.tx.status !== "1",
      expectRejection: false,
      invariant: "paid_once",
      paidDeltas: [{ account: providerAddress, expected: AMOUNT, actual: paid.delta }],
    });
    return;
  }

  const bps = scenario === "dispute-refund" ? 0 : scenario === "dispute-payment" ? 10000 : 5000;
  const disputed = transact({
    key: PAYER_KEY,
    to: escrow,
    signature: "openDispute(uint256,bytes32)",
    args: [opened.escrowId, keccak256Utf8(`${workloads.seed}:dispute:${scenario}`)],
    phase: "dispute",
    contractFunction: "openDispute",
  });
  const resolved = transact({
    key: ARBITRATOR_KEY,
    to: escrow,
    signature: "resolveDispute(uint256,uint256)",
    args: [opened.escrowId, String(bps)],
    phase: "settle",
    contractFunction: "resolveDispute",
  });
  const expected = amounts(bps);
  const payerClaim = claimOf(escrow, opened.escrowId, payerAddress);
  const providerClaim = claimOf(escrow, opened.escrowId, providerAddress);
  const deltas: Array<{ account: string; expected: bigint; actual: bigint }> = [];
  let withdrawFailed = false;
  if (expected.provider > 0n) {
    const paid = withdrawChecked(escrow, token, opened.escrowId, PROVIDER_KEY, providerAddress, providerClaim);
    deltas.push({ account: providerAddress, expected: expected.provider, actual: paid.delta });
    if (paid.tx.status !== "1") withdrawFailed = true;
  }
  if (expected.payer > 0n) {
    const paid = withdrawChecked(escrow, token, opened.escrowId, PAYER_KEY, payerAddress, payerClaim);
    deltas.push({ account: payerAddress, expected: expected.payer, actual: paid.delta });
    if (paid.tx.status !== "1") withdrawFailed = true;
  }
  finishSettlement({
    scenario,
    strategy,
    escrow,
    token,
    escrowId: opened.escrowId,
    count: 1,
    expectedState: "Settled",
    expectedPayer: expected.payer,
    expectedProvider: expected.provider,
    settlement: { payer: payerClaim, provider: providerClaim },
    action: "resolveDispute",
    actor: "arbitrator",
    lastRejected: disputed.status !== "1" || resolved.status !== "1" || withdrawFailed,
    expectRejection: false,
    invariant: "paid_once",
    paidDeltas: deltas,
  });
}

function artifactMissing(artifact: { bytes?: Uint8Array; url?: string } | undefined): boolean {
  return artifact === undefined || (artifact.bytes === undefined && (artifact.url === undefined || artifact.url.length === 0));
}

function offchainItem(strategy: Strategy, evidence: EvidenceExport, contract: string, escrowId: string, version: number, index: number, artifact: { bytes?: Uint8Array; url?: string } | undefined): { result: string; actualClass: Class } {
  if (strategy === "manifest-hash") {
    const commitment = verifyManifestCommitment({ manifest: evidence.manifest, storedManifestHash: evidence.manifestHash });
    const committed = libraryVerdict(commitment.status);
    if (committed.actualClass !== "valid") return committed;
    if (artifactMissing(artifact)) return { result: "MissingArtifact", actualClass: "unknown" };
    try {
      const item = evidence.manifest.items[index];
      if (!item) return { result: "NotMember", actualClass: "invalid" };
      const present = artifact ?? {};
      const actual = item.evidenceType === EVIDENCE_TYPE_LABELS.urlReference ? hashUrlReference(present.url ?? "") : hashFileBytes(present.bytes ?? new Uint8Array());
      if (actual !== item.contentHash) return { result: OffchainStatus.ContentHashMismatch, actualClass: "invalid" };
      return { result: "Valid", actualClass: "valid" };
    } catch {
      return { result: OffchainStatus.MissingArtifact, actualClass: "unknown" };
    }
  }
  const verdict = verifyExportLeaf({
    evidenceExport: evidence,
    index,
    artifact: artifactMissing(artifact) ? {} : artifact,
    binding: bindingFor(contract, escrowId, version),
    checkProof: strategy === "merkle-root",
  });
  sink += String(verdict.status).length;
  return libraryVerdict(verdict.status);
}

function recordOffchainBatch(input: {
  strategy: Strategy;
  evidence: EvidenceExport;
  contract: string;
  escrowId: string;
  count: number;
  size: number;
  mix: Mix;
  version: number;
  items: number;
  tamper: string;
  artifactAt: (index: number) => { bytes?: Uint8Array; url?: string } | undefined;
  expected: Class;
  integrity: Class;
  availabilityVerdict: Class;
  availability: string;
  note: string;
  dataset?: string;
}): void {
  let result = "Valid";
  let actual: Class = "valid";
  for (let index = 0; index < input.items; index += 1) {
    const verdict = offchainItem(input.strategy, input.evidence, input.contract, input.escrowId, input.version, index, input.artifactAt(index));
    if (verdict.actualClass !== "valid") {
      result = verdict.result;
      actual = verdict.actualClass;
      break;
    }
  }
  const proofs = input.evidence.leaves.slice(0, input.items).map((leaf) => leaf.proof);
  recordVerification({
    strategy: input.strategy,
    count: input.count,
    size: input.size,
    mix: input.mix,
    version: input.version,
    itemsVerified: input.items,
    itemIndex: "",
    mode: "offchain",
    tamper: input.tamper,
    availability: input.availability,
    expected: input.expected,
    result,
    actual,
    integrity: input.integrity,
    availabilityVerdict: input.availabilityVerdict,
    proofBytes: proofs.reduce((sum, proof) => sum + proofBytes(proof), 0),
    proofDepth: proofs.reduce((max, proof) => Math.max(max, proof.length), 0),
    manifestBytes: manifestBytesOf(input.evidence.manifest),
    gas: null,
    dataset: input.dataset,
    note: input.note,
    callExpected: false,
  });
}

function onchainLeaf(strategy: Strategy, escrow: string, escrowId: string, leaf: EvidenceExportLeaf, patch?: { escrowId?: string; deliveryVersion?: number; contentHash?: string; chainId?: string; escrowContract?: string }, proof?: Hex[]): { result: string; actualClass: Class; gas: number | null } {
  const tuple = leafTuple(leaf, patch);
  if (strategy === "individual-hash") {
    const traced = traceCall(escrow, `verifyEvidence(uint256,${LEAF_FIELDS})(uint8)`, [escrowId, tuple]);
    const verdict = chainVerdict(traced.decoded);
    return { ...verdict, gas: traced.gas };
  }
  const proofArg = `[${(proof ?? leaf.proof).join(",")}]`;
  const traced = traceCall(escrow, `verifyEvidence(uint256,${LEAF_FIELDS},bytes32[])(uint8)`, [escrowId, tuple, proofArg]);
  const verdict = chainVerdict(traced.decoded);
  return { ...verdict, gas: traced.gas };
}

function recordChain(input: {
  strategy: Strategy;
  escrow: string;
  escrowId: string;
  evidence: EvidenceExport;
  count: number;
  size: number;
  mix: Mix;
  version: number;
  index: number;
  tamper: string;
  expected: Class;
  integrity: Class;
  availabilityVerdict: Class;
  availability: string;
  note: string;
  dataset?: string;
  patch?: { escrowId?: string; deliveryVersion?: number; contentHash?: string; chainId?: string; escrowContract?: string };
  proof?: Hex[];
}): void {
  const leaf = input.evidence.leaves[input.index];
  if (!leaf) return;
  let verdict = { result: "error", actualClass: "invalid" as Class, gas: null as number | null };
  try {
    verdict = onchainLeaf(input.strategy, input.escrow, input.escrowId, leaf, input.patch, input.proof);
  } catch (err) {
    verdict = { result: err instanceof Error ? err.message.slice(0, 180) : "call failed", actualClass: "invalid", gas: null };
  }
  const usedProof = input.proof ?? leaf.proof;
  recordVerification({
    strategy: input.strategy,
    count: input.count,
    size: input.size,
    mix: input.mix,
    version: input.version,
    itemsVerified: 1,
    itemIndex: String(input.index),
    mode: "onchain_call",
    tamper: input.tamper,
    availability: input.availability,
    expected: input.expected,
    result: verdict.result,
    actual: verdict.actualClass,
    integrity: input.integrity,
    availabilityVerdict: input.availabilityVerdict,
    proofBytes: proofBytes(usedProof),
    proofDepth: usedProof.length,
    manifestBytes: manifestBytesOf(input.evidence.manifest),
    gas: verdict.gas,
    dataset: input.dataset,
    note: input.note,
    callExpected: true,
  });
}

function recordManifestCall(input: {
  strategy: Strategy;
  escrow: string;
  escrowId: string;
  evidence: EvidenceExport;
  count: number;
  size: number;
  mix: Mix;
  version: number;
  itemsVerified: number;
  tamper: string;
  expected: Class;
  integrity: Class;
  availabilityVerdict: Class;
  availability: string;
  note: string;
  hash: Hex;
  deliveryVersion: number;
  call: boolean;
  dataset?: string;
}): void {
  if (!input.call) {
    recordVerification({
      strategy: input.strategy,
      count: input.count,
      size: input.size,
      mix: input.mix,
      version: input.version,
      itemsVerified: input.itemsVerified,
      itemIndex: "",
      mode: "onchain_call",
      tamper: input.tamper,
      availability: input.availability,
      expected: input.expected,
      result: "not_verifiable",
      actual: "not_verifiable",
      integrity: input.integrity,
      availabilityVerdict: input.availabilityVerdict,
      proofBytes: 0,
      proofDepth: 0,
      manifestBytes: manifestBytesOf(input.evidence.manifest),
      gas: null,
      dataset: input.dataset,
      note: input.note,
      callExpected: false,
    });
    return;
  }
  let decoded = "";
  let gas: number | null = null;
  try {
    const traced = traceCall(input.escrow, "verifyManifestHash(uint256,uint32,bytes32)(uint8)", [input.escrowId, String(input.deliveryVersion), input.hash]);
    decoded = traced.decoded;
    gas = traced.gas;
  } catch (err) {
    decoded = err instanceof Error ? err.message.slice(0, 180) : "call failed";
  }
  const verdict = chainVerdict(decoded);
  recordVerification({
    strategy: input.strategy,
    count: input.count,
    size: input.size,
    mix: input.mix,
    version: input.version,
    itemsVerified: input.itemsVerified,
    itemIndex: "",
    mode: "onchain_call",
    tamper: input.tamper,
    availability: input.availability,
    expected: input.expected,
    result: verdict.result,
    actual: verdict.actualClass,
    integrity: input.integrity,
    availabilityVerdict: input.availabilityVerdict,
    proofBytes: 0,
    proofDepth: 0,
    manifestBytes: manifestBytesOf(input.evidence.manifest),
    gas,
    dataset: input.dataset,
    note: input.note,
    callExpected: true,
  });
}

function verifyCanonical(strategy: Strategy, escrow: string, count: number): void {
  resetToDeploy();
  const size = 32;
  const mix: Mix = "all-file";
  const artifacts = artifactsFor(count, size, mix);
  const opened = openFunded({
    escrow,
    strategy,
    count,
    size,
    mix,
    evidenceType: EVIDENCE_TYPE_LABELS.file,
    lifecycleId: `${strategy}|verify|n=${count}`,
    deadline: chainNow() + 7 * 24 * 3600,
  });
  const evidence = buildDelivery(escrow, Number(opened.escrowId), artifacts, 1);
  submitDelivery({
    strategy,
    escrow,
    escrowId: opened.escrowId,
    evidence,
    count,
    size,
    mix,
    evidenceType: EVIDENCE_TYPE_LABELS.file,
    lifecycleId: `${strategy}|verify|n=${count}`,
    version: 1,
  });
  const manifestBytes = manifestBytesOf(evidence.manifest);
  for (const items of kPlan(count)) {
    recordOffchainBatch({
      strategy,
      evidence,
      contract: escrow,
      escrowId: opened.escrowId,
      count,
      size,
      mix,
      version: 1,
      items,
      tamper: "none",
      artifactAt: (index) => artifactInput(artifacts[index]!),
      expected: "valid",
      integrity: "valid",
      availabilityVerdict: "available",
      availability: "all_present",
      note: "Honest artifacts. Off-chain check of the first K items.",
    });
    recordOffchainBatch({
      strategy,
      evidence,
      contract: escrow,
      escrowId: opened.escrowId,
      count,
      size,
      mix,
      version: 1,
      items,
      tamper: "modified_file",
      artifactAt: (index) => (index === 0 ? tamperedInput(artifacts[0]!) : artifactInput(artifacts[index]!)),
      expected: "invalid",
      integrity: "invalid",
      availabilityVerdict: "available",
      availability: "all_present",
      note: "Item 0 bytes or URL differ from the manifest. The artifact is present.",
    });
  }
  recordOffchainBatch({
    strategy,
    evidence,
    contract: escrow,
    escrowId: opened.escrowId,
    count,
    size,
    mix,
    version: 1,
    items: 1,
    tamper: "missing_artifact",
    artifactAt: () => undefined,
    expected: "unknown",
    integrity: "unknown",
    availabilityVerdict: "unavailable",
    availability: "missing_artifact",
    note: "The verifier does not have item 0. This is not an integrity failure.",
  });
  const wrongChain = verifyExportLeaf({
    evidenceExport: { ...evidence, leaves: evidence.leaves.map((leaf, index) => index === 0 ? { ...leaf, fields: { ...leaf.fields, chainId: 1n } } : leaf) },
    index: 0,
    artifact: artifactInput(artifacts[0]!),
    binding: bindingFor(escrow, opened.escrowId, 1),
    checkProof: false,
  });
  const wrongChainVerdict = libraryVerdict(wrongChain.status);
  recordVerification({
    strategy, count, size, mix, version: 1, itemsVerified: 1, itemIndex: "0", mode: "offchain", tamper: "wrong_chain", availability: "all_present", expected: "invalid", result: wrongChainVerdict.result, actual: wrongChainVerdict.actualClass, integrity: "invalid", availabilityVerdict: "available", proofBytes: proofBytes(evidence.leaves[0]!.proof), proofDepth: evidence.leaves[0]!.proof.length, manifestBytes, gas: null, note: "Leaf chain id was changed before the off-chain binding check.", callExpected: false,
  });
  if (strategy === "manifest-hash") {
    const missingManifest = verifyManifestCommitment({});
    const missingVerdict = libraryVerdict(missingManifest.status);
    recordVerification({
      strategy, count, size, mix, version: 1, itemsVerified: count, itemIndex: "", mode: "offchain", tamper: "missing_manifest", availability: "missing_manifest", expected: "not_verifiable", result: missingVerdict.result, actual: missingVerdict.actualClass, integrity: "not_verifiable", availabilityVerdict: "unavailable", proofBytes: 0, proofDepth: 0, manifestBytes, gas: null, note: "Manifest hash escrow cannot check items without the manifest document.", callExpected: false,
    });
    for (const items of kPlan(count)) {
      recordManifestCall({
        strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, itemsVerified: items, tamper: "none", expected: items === count ? "valid" : "not_verifiable", integrity: items === count ? "valid" : "not_verifiable", availabilityVerdict: "available", availability: "all_present", note: items === count ? "One on-chain manifest hash covers the whole delivery." : "A subset of items is not an on-chain manifest check.", hash: evidence.manifestHash, deliveryVersion: 1, call: items === count,
      });
    }
    recordManifestCall({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, itemsVerified: 1, tamper: "modified_file", expected: "not_verifiable", integrity: "not_verifiable", availabilityVerdict: "available", availability: "all_present", note: "verifyManifestHash takes a manifest hash, not file bytes. A single-file change is not visible here.", hash: evidence.manifestHash, deliveryVersion: 1, call: false,
    });
    recordManifestCall({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, itemsVerified: count, tamper: "modified_manifest", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Candidate manifest hash differs from the stored hash.", hash: keccak256Utf8(`${workloads.seed}:tamper-manifest`), deliveryVersion: 1, call: true,
    });
    recordManifestCall({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, itemsVerified: count, tamper: "wrong_version", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Delivery version 99 has no stored manifest hash.", hash: evidence.manifestHash, deliveryVersion: 99, call: true,
    });
    recordManifestCall({
      strategy, escrow, escrowId: "0", evidence, count, size, mix, version: 1, itemsVerified: count, tamper: "wrong_escrow", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Escrow id 0 is not an opened escrow.", hash: evidence.manifestHash, deliveryVersion: 1, call: true,
    });
  } else {
    for (let index = 0; index < count; index += 1) {
      recordChain({
        strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index, tamper: "none", expected: "valid", integrity: "valid", availabilityVerdict: "available", availability: "all_present", note: "Honest leaf against the stored commitment.",
      });
    }
    recordChain({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "modified_file", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Leaf content hash does not match the stored commitment.", patch: { contentHash: keccak256Utf8(`${workloads.seed}:tamper:${opened.escrowId}`) },
    });
    recordChain({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "wrong_escrow", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Leaf escrow id does not match the call.", patch: { escrowId: String(Number(opened.escrowId) + 999) },
    });
    recordChain({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "wrong_contract", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Leaf names a different contract.", patch: { escrowContract: payerAddress },
    });
    recordChain({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "wrong_chain", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Leaf chain id is 1.", patch: { chainId: "1" },
    });
    recordChain({
      strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "wrong_version", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Delivery version 99 was not submitted.", patch: { deliveryVersion: 99 },
    });
    if (strategy === "merkle-root") {
      recordChain({
        strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "wrong_proof", expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Proof sibling is not the stored tree's sibling.", proof: [keccak256Utf8(`${workloads.seed}:wrong-proof`)],
      });
      if (evidence.leaves[0]!.proof.length > 0) {
        recordChain({
          strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "missing_proof", expected: "invalid", integrity: "valid", availabilityVerdict: "unavailable", availability: "missing_proof", note: "Honest leaf with an empty proof. The file content still matches the leaf.", proof: [],
        });
      }
    }
  }
  const missingEverything = verifyManifestCommitment({});
  const unreachable = libraryVerdict(missingEverything.status);
  recordVerification({
    strategy, count, size, mix, version: 1, itemsVerified: 0, itemIndex: "", mode: "offchain", tamper: "unreachable_storage", availability: "unreachable_storage", expected: "not_verifiable", result: unreachable.result, actual: unreachable.actualClass, integrity: "not_verifiable", availabilityVerdict: "not_verifiable", proofBytes: null, proofDepth: null, manifestBytes: null, gas: null, note: "No manifest and no artifact were supplied. Nothing was verified.", callExpected: false,
  });
}

function verifyRevision(strategy: Strategy, escrow: string): void {
  resetToDeploy();
  const artifacts = artifactsFor(1, 32, "all-file");
  const opened = openFunded({
    escrow, strategy, count: 1, size: 32, mix: "all-file", evidenceType: EVIDENCE_TYPE_LABELS.file, lifecycleId: `${strategy}|revision-verify`, deadline: chainNow() + 7 * 24 * 3600,
  });
  const first = buildDelivery(escrow, Number(opened.escrowId), artifacts, 1);
  submitDelivery({ strategy, escrow, escrowId: opened.escrowId, evidence: first, count: 1, size: 32, mix: "all-file", evidenceType: EVIDENCE_TYPE_LABELS.file, lifecycleId: `${strategy}|revision-verify`, version: 1 });
  transact({ key: PAYER_KEY, to: escrow, signature: "requestRevision(uint256,bytes32)", args: [opened.escrowId, keccak256Utf8(`${workloads.seed}:revision-verify`)], phase: "request_revision", contractFunction: "requestRevision" });
  const second = buildDelivery(escrow, Number(opened.escrowId), artifacts, 2);
  submitDelivery({ strategy, escrow, escrowId: opened.escrowId, evidence: second, count: 1, size: 32, mix: "all-file", evidenceType: EVIDENCE_TYPE_LABELS.file, lifecycleId: `${strategy}|revision-verify`, version: 2 });
  for (const version of [1, 2]) {
    const evidence = version === 1 ? first : second;
    if (strategy === "manifest-hash") {
      recordManifestCall({
        strategy, escrow, escrowId: opened.escrowId, evidence, count: 1, size: 32, mix: "all-file", version, itemsVerified: 1, tamper: "none", expected: "valid", integrity: "valid", availabilityVerdict: "available", availability: "all_present", note: "Earlier delivery versions stay stored after a revision.", hash: evidence.manifestHash, deliveryVersion: version, call: true, dataset: "revision",
      });
    } else {
      recordChain({
        strategy, escrow, escrowId: opened.escrowId, evidence, count: 1, size: 32, mix: "all-file", version, index: 0, tamper: "none", expected: "valid", integrity: "valid", availabilityVerdict: "available", availability: "all_present", note: "Earlier delivery versions stay stored after a revision.", dataset: "revision",
      });
    }
  }
}

function timeWorkloads(): void {
  const grids = [
    ...suite.artifactCounts.map((count) => ({ count, size: 32, mix: "all-file" as const, cases: ["valid", "modified", "missing_artifact"], ks: kPlan(count) })),
    ...suite.sizeCounts.flatMap((count) =>
      suite.artifactSizes.flatMap((size) =>
        suite.mixes
          .filter((mix) => !(size === 32 && mix === "all-file" && suite.artifactCounts.includes(count)))
          .map((mix) => ({ count, size, mix, cases: ["valid"], ks: kPlan(count).filter((items) => items === 1 || items === count) })),
      ),
    ),
  ];
  const seen = new Set<string>();
  for (const grid of grids) {
    const gridKey = `${grid.count}:${grid.size}:${grid.mix}:${grid.cases.join("+")}:${grid.ks.join("+")}`;
    if (seen.has(gridKey)) continue;
    seen.add(gridKey);
    console.log(`time n=${grid.count} bytes=${grid.size} ${grid.mix}`);
    const artifacts = artifactsFor(grid.count, grid.size, grid.mix);
    const contentHashes = artifacts.map((artifact) => contentHashOf(artifact));
    timeSeries({
      strategy: "shared",
      count: grid.count,
      size: grid.size,
      mix: grid.mix,
      itemsVerified: grid.count,
      operation: "content_hash",
      caseName: "valid",
      work: () => {
        for (const artifact of artifacts) sink += contentHashOf(artifact).length;
      },
    });
    for (const strategy of ["individual-hash", "manifest-hash", "merkle-root"] as Strategy[]) {
      timeSeries({
        strategy,
        count: grid.count,
        size: grid.size,
        mix: grid.mix,
        itemsVerified: grid.count,
        operation: "proof_generation",
        caseName: "valid",
        work: () => {
          const manifest = buildManifest({
            chainId: CHAIN_ID,
            escrowContract: payerAddress,
            escrowId: 1,
            deliveryVersion: 1,
            items: artifacts.map((artifact, index) => ({
              index,
              evidenceType: evidenceTypeOf(artifact),
              contentHash: contentHashes[index]!,
              salt: keccak256Utf8(`${workloads.seed}:salt:${index}`),
              byteLength: artifact.kind === "file" ? artifact.bytes.byteLength : artifact.url.length,
              storageKey: storageKey(index),
            })),
          });
          const fields = manifestToLeafFields(manifest);
          if (strategy === "individual-hash") {
            for (const field of fields) sink += hashEvidenceLeaf(field).length;
          } else if (strategy === "manifest-hash") {
            sink += hashManifest(manifest).length;
          } else {
            const tree = buildDeliveryTree(fields);
            for (let index = 0; index < fields.length; index += 1) sink += tree.getProof(index).length;
          }
        },
      });
      const evidence = buildDelivery(payerAddress, 1, artifacts, 1);
      for (const items of grid.ks) {
        for (const caseName of grid.cases) {
          timeSeries({
            strategy,
            count: grid.count,
            size: grid.size,
            mix: grid.mix,
            itemsVerified: items,
            operation: "verification",
            caseName,
            work: () => {
              // One manifest hash per trial. Per-item work does not re-parse the export.
              if (strategy === "manifest-hash") sink += hashManifest(evidence.manifest).length;
              for (let index = 0; index < items; index += 1) {
                const artifact = caseName === "missing_artifact" && index === 0 ? undefined : caseName === "modified" && index === 0 ? tamperedInput(artifacts[0]!) : artifactInput(artifacts[index]!);
                const item = evidence.manifest.items[index];
                const leaf = evidence.leaves[index];
                if (!item || !leaf || artifactMissing(artifact)) {
                  sink += 1;
                  continue;
                }
                const present = artifact ?? {};
                const content = item.evidenceType === EVIDENCE_TYPE_LABELS.urlReference ? hashUrlReference(present.url ?? "") : hashFileBytes(present.bytes ?? new Uint8Array());
                sink += content === item.contentHash ? 1 : 2;
                if (strategy === "individual-hash") sink += hashEvidenceLeaf(leaf.fields) === leaf.leafHash ? 1 : 2;
                if (strategy === "merkle-root") sink += verifyLeafProof(evidence.root, leaf.fields, leaf.proof) ? 1 : 2;
              }
            },
          });
        }
      }
    }
  }
}

function runSizeSweep(strategy: Strategy, escrow: string): void {
  for (const count of suite.sizeCounts) {
    for (const size of suite.artifactSizes) {
      for (const mix of suite.mixes) {
        resetToDeploy();
        const artifacts = artifactsFor(count, size, mix);
        const evidenceType = mixLabel(mix, artifacts);
        const lifecycleId = `${strategy}|size-sweep|${mix}|bytes=${size}|n=${count}`;
        console.log(`size ${strategy} n=${count} bytes=${size} ${mix}`);
        const opened = openFunded({
          escrow, strategy, count, size, mix, evidenceType, lifecycleId, deadline: chainNow() + 7 * 24 * 3600, record: true,
        });
        const evidence = buildDelivery(escrow, Number(opened.escrowId), artifacts, 1);
        submitDelivery({ strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, evidenceType, lifecycleId, version: 1, record: true });
        if (strategy === "manifest-hash") {
          recordManifestCall({
            strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, itemsVerified: count, tamper: "none", expected: "valid", integrity: "valid", availabilityVerdict: "available", availability: "all_present", note: "Size-sweep chain check of the whole manifest hash.", hash: evidence.manifestHash, deliveryVersion: 1, call: true, dataset: "size-sweep",
          });
        } else {
          recordChain({
            strategy, escrow, escrowId: opened.escrowId, evidence, count, size, mix, version: 1, index: 0, tamper: "none", expected: "valid", integrity: "valid", availabilityVerdict: "available", availability: "all_present", note: "Size-sweep chain check of item 0. The call passes a hash, not the file bytes.", dataset: "size-sweep",
          });
        }
        recordOffchainBatch({
          strategy, evidence, contract: escrow, escrowId: opened.escrowId, count, size, mix, version: 1, items: 1, tamper: "none", artifactAt: () => artifactInput(artifacts[0]!), expected: "valid", integrity: "valid", availabilityVerdict: "available", availability: "all_present", note: "Size-sweep off-chain check of item 0.", dataset: "size-sweep",
        });
        recordOffchainBatch({
          strategy, evidence, contract: escrow, escrowId: opened.escrowId, count, size, mix, version: 1, items: 1, tamper: "modified_file", artifactAt: () => tamperedInput(artifacts[0]!), expected: "invalid", integrity: "invalid", availabilityVerdict: "available", availability: "all_present", note: "Size-sweep tampered item 0.", dataset: "size-sweep",
        });
      }
    }
  }
}

function checkSizeFairness(): void {
  const groups = new Map<string, Map<string, string[]>>();
  for (const row of sizeRows) {
    const key = `${row.artifact_count}|${row.artifact_bytes}|${row.evidence_mix}`;
    const phases = groups.get(key) ?? new Map<string, string[]>();
    const sequence = phases.get(row.strategy) ?? [];
    if (row.lifecycle_id.endsWith(`|${row.strategy}|size-sweep|${row.evidence_mix}|bytes=${row.artifact_bytes}|n=${row.artifact_count}`) || true) {
      sequence.push(row.function_name);
    }
    phases.set(row.strategy, sequence);
    groups.set(key, phases);
  }
  for (const [key, phases] of groups) {
    const sequences = [...phases.values()].map((sequence) => sequence.join(","));
    if (new Set(sequences).size !== 1) throw new Error(`Size-sweep phase sequence differs for ${key}: ${sequences.join(" | ")}`);
  }
  for (const row of sizeRows.filter((item) => item.function_name === "submit" && item.tx_success)) {
    const slots = row.evidence_storage_slots_written ?? 0;
    const minimum = row.strategy === "individual-hash" ? row.artifact_count : 1;
    if (slots < minimum) throw new Error(`size submit ${row.strategy} n=${row.artifact_count} wrote ${slots} slots`);
  }
}

function foundryValue(key: string): string {
  const text = readFileSync(join(CONTRACTS, "foundry.toml"), "utf8");
  const match = text.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, "m"));
  return match?.[1]?.trim().replaceAll('"', "") ?? "unknown";
}

function newestCostFull(): string | null {
  const names = readdirSync(RAW).filter((name) => /^cost-full-\d+\.csv$/.test(name)).sort();
  const name = names[names.length - 1];
  return name ? join(RAW, name) : null;
}

function writeMetadata(blockGasLimit: string): void {
  const cpu = cpus();
  const meminfo = readFileSync("/proc/meminfo", "utf8");
  const oz = JSON.parse(readFileSync(join(CONTRACTS, "lib/openzeppelin-contracts/package.json"), "utf8")) as { version: string };
  const evidencePkg = JSON.parse(readFileSync(join(ROOT, "packages/evidence/package.json"), "utf8")) as { dependencies: Record<string, string> };
  const document = {
    runId,
    generatorVersion: workloads.generatorVersion,
    command: `pnpm experiment:research:${SUITE}`,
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
    ramKiB: meminfo.match(/^MemTotal:\s+(\d+)/m)?.[1] ?? "unknown",
    chainId: CHAIN_ID,
    blockGasLimit,
    rpc: RPC,
    suite,
    kRule: "K is 1, min(3, count) when distinct, and count when count > 1. Items are the first K manifest indexes.",
    verificationModes: "offchain and onchain_call. Contracts expose view functions, so there is no on-chain verification transaction. verification_gas is one debug_traceCall observation. verification timing is not RPC latency.",
    timing: "content_hash is shared. proof_generation is the strategy commitment after content hashes exist and does not shrink with K. verification rechecks K items: one manifest hash per trial for manifest-hash, one leaf hash per item for individual-hash, and one Merkle proof per item for merkle-root. It does not call parseExport per item, because that revalidates every leaf. Warmup and measured trials are both stored. Figures use phase=trial only.",
    sizeGrid: "Submit gas is mined from a cold post-deploy snapshot for each strategy, count, size, and mix. Half uses a file at even indexes and a URL reference at odd indexes, so count 1 is one file. URL commitments hash the canonical URL JSON and do not fetch the URL.",
    manifestLimit: "On-chain manifest verification cannot see one modified file or a subset of items. Those rows are not_verifiable. They are not false accepts and not false rejects.",
    missingProof: "Skipped when the honest Merkle proof is empty, which is the one-item tree.",
    authoritativeState: "Correctness amounts are claimable balances read from the escrow before withdrawal, and token balance deltas of the withdrawal. Lifecycle rows are not file-tamper rows.",
    costCrossCheck: "32-byte all-file submit gas is compared with the cost-full raw CSV. A difference that is exactly 12 gas per changed calldata zero byte is calldata pricing of a different hash, not a second measurement method.",
  };
  const path = join(RAW, `${runId}-metadata.json`);
  writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`);
  console.log(`Wrote ${path}`);
}

function deploy(): Record<Strategy, string> {
  process.env.PRIVATE_KEY = PAYER_KEY;
  process.env.PAYER_ADDRESS = payerAddress;
  process.env.MINT_AMOUNT = "1000000000000";
  const forged = spawnSync("forge", ["script", "script/Deploy.s.sol:Deploy", "--rpc-url", RPC, "--private-key", PAYER_KEY, "--broadcast", "-vv"], { encoding: "utf8", cwd: CONTRACTS });
  const output = `${forged.stdout ?? ""}\n${forged.stderr ?? ""}`;
  if (forged.status !== 0) throw new Error(output.slice(-4000));
  const pick = (label: string) => {
    const line = output.split("\n").find((entry) => entry.includes(label));
    const match = line?.match(/0x[0-9a-fA-F]{40}/);
    if (!match) throw new Error(`Deploy output missing ${label}`);
    return match[0];
  };
  return { "individual-hash": pick("IndividualHashEscrow"), "manifest-hash": pick("ManifestHashEscrow"), "merkle-root": pick("MerkleRootEscrow") };
}

function researchFailed(): string[] {
  const problems: string[] = [];
  for (const row of verificationRows) {
    if (row.false_accept || row.false_reject || !row.class_match) {
      problems.push(`${row.strategy} ${row.verification_mode} ${row.tamper_type} n=${row.artifact_count} expected ${row.expected_class} got ${row.result}/${row.actual_class}`);
    }
  }
  for (const row of correctnessRows) {
    if (!row.pass) problems.push(`correctness ${row.scenario_id} ${row.strategy}: ${row.failure_reason}`);
  }
  for (const row of sizeRows) {
    if (!row.tx_success) problems.push(`size ${row.strategy} ${row.function_name} n=${row.artifact_count} ${row.revert_reason}`);
  }
  return problems;
}

async function waitForChain(): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = spawnSync("cast", ["chain-id", "--rpc-url", RPC], { encoding: "utf8" });
    if (result.status === 0 && result.stdout.trim().startsWith("31337")) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Anvil did not answer on ${RPC}`);
}

let anvil: ChildProcess | undefined;

async function main(): Promise<void> {
  gitCommit = tool("git", ["-C", ROOT, "rev-parse", "HEAD"]);
  dirty = tool("git", ["-C", ROOT, "status", "--porcelain"]).length > 0;
  runId = `research-${SUITE}-${Date.now()}`;
  payerAddress = addressOf(PAYER_KEY);
  providerAddress = addressOf(PROVIDER_KEY);
  arbitratorAddress = addressOf(ARBITRATOR_KEY);
  strangerAddress = addressOf(STRANGER_KEY);
  mkdirSync(RAW, { recursive: true });
  anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", "8550", "--chain-id", String(CHAIN_ID), "--silent"], { stdio: "ignore" });
  await waitForChain();
  const blockGasLimit = firstToken(tool("cast", ["block", "latest", "--rpc-url", RPC, "--field", "gasLimit"]));
  const contracts = deploy();
  const token = call(contracts["individual-hash"], "token()(address)", []);
  snapshotId = freshSnapshot();
  const strategies = Object.entries(contracts) as Array<[Strategy, string]>;
  const scenarios = ["accept", "revision-accept", "dispute-refund", "dispute-payment", "dispute-split", "missed-delivery", "review-timeout", "cancel-unfunded", "unauthorized", "invalid-transition", "second-settlement", "second-withdrawal"];
  for (const scenario of scenarios) {
    for (const [strategy, escrow] of strategies) {
      console.log(`correctness ${scenario} ${strategy}`);
      runLifecycle(strategy, escrow, token, scenario);
    }
  }
  for (const count of suite.artifactCounts) {
    for (const [strategy, escrow] of strategies) {
      console.log(`verify n=${count} ${strategy}`);
      verifyCanonical(strategy, escrow, count);
    }
  }
  for (const [strategy, escrow] of strategies) verifyRevision(strategy, escrow);
  for (const [strategy, escrow] of strategies) runSizeSweep(strategy, escrow);
  console.log("timing");
  timeWorkloads();
  checkSizeFairness();
  const verificationHeader = ["run_id", "git_commit", "dirty_flag", "strategy", "artifact_count", "artifact_bytes", "evidence_mix", "delivery_version", "items_verified", "item_index", "verification_mode", "tamper_type", "availability_state", "expected_class", "result", "actual_class", "integrity_verdict", "availability_verdict", "false_accept", "false_reject", "class_match", "proof_bytes", "proof_depth", "manifest_bytes", "verification_gas", "dataset", "note"];
  const sampleHeader = ["run_id", "git_commit", "dirty_flag", "strategy", "artifact_count", "artifact_bytes", "evidence_mix", "items_verified", "operation", "case_name", "trial_index", "phase", "elapsed_ms"];
  const correctnessHeader = ["run_id", "git_commit", "dirty_flag", "scenario_id", "category", "strategy", "artifact_count", "expected_final_state", "actual_final_state", "expected_payer_amount", "actual_payer_amount", "expected_provider_amount", "actual_provider_amount", "action_attempted", "actor_role", "rejected_as_expected", "invariant_checked", "invariant_held", "pass", "failure_reason", "tamper_type", "availability_state", "integrity_verdict", "availability_verdict", "false_accept", "false_reject"];
  const sizeHeader = ["run_id", "git_commit", "dirty_flag", "strategy", "scenario", "function_name", "contract_function", "artifact_count", "delivery_version", "gas_used", "calldata_bytes", "calldata_zero_bytes", "calldata_nonzero_bytes", "evidence_storage_slots_written", "tx_success", "revert_reason", "tx_hash", "escrow_id", "lifecycle_id", "artifact_bytes", "evidence_type", "evidence_mix"];
  const verificationPath = join(RAW, `${runId}-verification.csv`);
  const samplePath = join(RAW, `${runId}-timing-samples.csv`);
  const correctnessPath = join(RAW, `${runId}-correctness.csv`);
  const sizePath = join(RAW, `${runId}-size-sweep.csv`);
  writeCsv(verificationPath, verificationHeader, verificationRows);
  writeCsv(samplePath, sampleHeader, sampleRows);
  writeCsv(correctnessPath, correctnessHeader, correctnessRows);
  writeCsv(sizePath, sizeHeader, sizeRows);
  writeMetadata(blockGasLimit);
  const costPath = newestCostFull();
  if (!costPath) throw new Error("No cost-full raw CSV to plot against");
  const report = spawnSync("python3", [join(ROOT, "experiments/analysis/build_report.py"), "--cost", costPath, "--verification", verificationPath, "--samples", samplePath, "--correctness", correctnessPath, "--size", sizePath], { encoding: "utf8" });
  process.stdout.write(report.stdout ?? "");
  process.stderr.write(report.stderr ?? "");
  const problems = researchFailed();
  if (problems.length) {
    console.error(problems.slice(0, 20).join("\n"));
    throw new Error(`${problems.length} research checks failed`);
  }
  if (report.status !== 0) throw new Error("analysis script failed");
  console.log(`${verificationRows.length} verification rows, ${sampleRows.length} timing samples, ${correctnessRows.length} correctness rows, ${sizeRows.length} size-sweep txs, run ${runId}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => {
    anvil?.kill("SIGTERM");
  });
