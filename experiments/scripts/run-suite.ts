/**
 * Headless gas and size measurements for the three escrow variants.
 * Starts a private Anvil on 127.0.0.1:8546, deploys, and writes JSON receipts.
 * Anvil's published default keys are used only against that local port.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import {
  EvidenceStatus,
  OffchainStatus,
  buildExport,
  buildManifest,
  canonicalizeManifest,
  hashFileBytes,
  hashManifest,
  keccak256Utf8,
  manifestLeafHashes,
  verifyExportLeaf,
} from "../../packages/evidence/src/index.ts";
import type { EvidenceExport, EvidenceExportLeaf, Hex } from "../../packages/shared/src/index.ts";
import { writeTables } from "./summarize.ts";

const SUITE = process.argv[2] === "full" ? "full" : "small";
const RPC = "http://127.0.0.1:8546";
const CHAIN_ID = 31337;
const SEED = "evidencebound-synthetic-1";
const AMOUNT = "1000000";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const CONTRACTS = join(ROOT, "packages/contracts");
const PAYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PROVIDER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const ARBITRATOR_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const STRANGER_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
const STATUS_NAMES = ["Valid", "UnknownEscrow", "WrongSchema", "WrongChain", "WrongContract", "WrongEscrow", "UnknownDelivery", "NotMember"] as const;

type VariantName = "individual-hash" | "manifest-hash" | "merkle-root";

type Measurement = {
  scenario: string;
  variant: VariantName;
  artifactCount: number;
  deliveryVersion: number;
  functionName: string;
  executionKind: "mined" | "call" | "off-chain";
  gasUsed: number | null;
  calldataBytes: number | null;
  manifestBytes: number | null;
  proofBytes: number | null;
  txHash: string | null;
  expected: string;
  actual: string;
  pass: boolean;
  failureReason: string | null;
};

type Timing = {
  operation: string;
  variant: VariantName;
  artifactCount: number;
  trials: number;
  medianMs: number;
  p95Ms: number;
};

type Delivery = {
  variant: VariantName;
  escrow: string;
  id: number;
  evidenceExport: EvidenceExport;
};

const records: Measurement[] = [];
const timings: Timing[] = [];
const deliveries: Delivery[] = [];

function tool(bin: string, args: string[]): string {
  const result = spawnSync(bin, args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`${bin} ${args.join(" ")}\n${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

function addressOf(key: string): string {
  return tool("cast", ["wallet", "address", "--private-key", key]);
}

function numeric(value: string | number | undefined): number {
  if (typeof value === "number") return value;
  if (value === undefined) throw new Error("missing numeric value");
  return value.startsWith("0x") ? Number(BigInt(value)) : Number(value);
}

function succeeded(status: string): boolean {
  return status === "1" || status === "0x1";
}

function send(
  key: string,
  to: string,
  signature: string,
  args: string[],
  gasLimit?: number,
): { hash: string; gasUsed: number; status: string } {
  const argv = ["send", "--json", "--rpc-url", RPC, "--private-key", key];
  if (gasLimit !== undefined) argv.push("--gas-limit", String(gasLimit));
  argv.push(to, signature, ...args);
  const output = tool("cast", argv);
  const receipt = JSON.parse(output) as { transactionHash?: string; gasUsed?: string | number; status?: string };
  const hash = receipt.transactionHash;
  if (!hash) throw new Error(`No transaction hash from cast send: ${output.slice(0, 400)}`);
  return { hash, gasUsed: numeric(receipt.gasUsed), status: String(receipt.status ?? "1") };
}

function calldataBytes(signature: string, args: string[]): number {
  const data = tool("cast", ["calldata", signature, ...args]);
  return (data.length - 2) / 2;
}

function now(): number {
  return Number(tool("cast", ["block", "latest", "--rpc-url", RPC, "--field", "timestamp"]).split(/\s+/)[0]);
}

function fileBytes(index: number): Uint8Array {
  return Uint8Array.from(Buffer.from(keccak256Utf8(`${SEED}:file:${index}`).slice(2), "hex"));
}

function salt(index: number): Hex {
  return keccak256Utf8(`${SEED}:salt:${index}`);
}

function buildDelivery(contract: string, escrowId: number, count: number, deliveryVersion = 1): EvidenceExport {
  const manifest = buildManifest({
    chainId: CHAIN_ID,
    escrowContract: contract,
    escrowId,
    deliveryVersion,
    items: Array.from({ length: count }, (_, index) => {
      const bytes = fileBytes(index);
      return {
        index,
        evidenceType: "evidencebound.file.v1",
        contentHash: hashFileBytes(bytes),
        salt: salt(index),
        byteLength: bytes.byteLength,
        storageKey: `seed${SEED}${index}`.replace(/[^a-z0-9]/gi, "").slice(0, 32),
      };
    }),
  });
  return buildExport(manifest);
}

function proofBytes(evidenceExport: EvidenceExport): number {
  return evidenceExport.leaves.reduce((sum, leaf) => sum + leaf.proof.reduce((inner, part) => inner + (part.length - 2) / 2, 0), 0);
}

function recordMined(input: {
  scenario: string;
  variant: VariantName;
  artifactCount: number;
  deliveryVersion?: number;
  functionName: string;
  signature: string;
  args: string[];
  to: string;
  key: string;
  manifestBytes: number | null;
  proofBytes: number | null;
  expect?: "success" | "revert";
  gasLimit?: number;
}): Measurement {
  const bytes = calldataBytes(input.signature, input.args);
  const expect = input.expect ?? "success";
  const base = {
    scenario: input.scenario,
    variant: input.variant,
    artifactCount: input.artifactCount,
    deliveryVersion: input.deliveryVersion ?? 1,
    functionName: input.functionName,
    executionKind: "mined" as const,
    calldataBytes: bytes,
    manifestBytes: input.manifestBytes,
    proofBytes: input.proofBytes,
  };
  try {
    const receipt = send(input.key, input.to, input.signature, input.args, input.gasLimit);
    const success = succeeded(receipt.status);
    const pass = expect === "success" ? success : !success;
    const row: Measurement = {
      ...base,
      gasUsed: receipt.gasUsed,
      txHash: receipt.hash,
      expected: expect,
      actual: success ? "success" : "revert",
      pass,
      failureReason: pass ? null : `expected ${expect}, got ${success ? "success" : "revert"}`,
    };
    records.push(row);
    return row;
  } catch (err) {
    const row: Measurement = {
      ...base,
      gasUsed: null,
      txHash: null,
      expected: expect,
      actual: "error",
      pass: false,
      failureReason: err instanceof Error ? err.message.slice(0, 500) : "send failed",
    };
    records.push(row);
    return row;
  }
}

function openFunded(
  escrow: string,
  variant: VariantName,
  scenario: string,
  periods?: { deliveryDeadline?: number; review?: string; revision?: string },
): number {
  const deadline = String(periods?.deliveryDeadline ?? now() + 7 * 24 * 3600);
  const review = periods?.review ?? "259200";
  const revision = periods?.revision ?? "172800";
  const agreement = keccak256Utf8(`${SEED}:agreement:${variant}:${scenario}:${records.length}`);
  const template = keccak256Utf8("website-milestone-v1");
  const payer = addressOf(PAYER_KEY);
  const provider = addressOf(PROVIDER_KEY);
  const arbitrator = addressOf(ARBITRATOR_KEY);
  recordMined({
    scenario,
    variant,
    artifactCount: 0,
    functionName: "createEscrow",
    signature: "createEscrow(address,address,uint256,uint64,uint64,uint64,bytes32,bytes32)",
    args: [provider, arbitrator, AMOUNT, deadline, review, revision, agreement, template],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  const nextId = Number(tool("cast", ["call", escrow, "nextEscrowId()(uint256)", "--rpc-url", RPC]).split(/\s+/)[0]);
  const id = String(nextId - 1);
  recordMined({
    scenario,
    variant,
    artifactCount: 0,
    functionName: "approveAgreement",
    signature: "approveAgreement(uint256,bytes32)",
    args: [id, agreement],
    to: escrow,
    key: PROVIDER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  const token = tool("cast", ["call", escrow, "token()(address)", "--rpc-url", RPC]).split(/\s+/)[0]!;
  recordMined({
    scenario,
    variant,
    artifactCount: 0,
    functionName: "approve",
    signature: "approve(address,uint256)",
    args: [escrow, AMOUNT],
    to: token,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario,
    variant,
    artifactCount: 0,
    functionName: "fund",
    signature: "fund(uint256)",
    args: [id],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  void payer;
  return Number(id);
}

function submit(
  escrow: string,
  variant: VariantName,
  id: number,
  evidenceExport: EvidenceExport,
  scenario: string,
  deliveryVersion = 1,
): Measurement {
  const manifestBytes = Buffer.byteLength(canonicalizeManifest(evidenceExport.manifest));
  const proofs = proofBytes(evidenceExport);
  const count = String(evidenceExport.declaredItemCount);
  const shared = {
    scenario,
    variant,
    artifactCount: evidenceExport.declaredItemCount,
    deliveryVersion,
    functionName: "submitDelivery",
    to: escrow,
    key: PROVIDER_KEY,
    manifestBytes,
    proofBytes: variant === "merkle-root" ? proofs : 0,
  };
  if (variant === "individual-hash") {
    const list = `[${evidenceExport.leaves.map((leaf) => leaf.leafHash).join(",")}]`;
    return recordMined({
      ...shared,
      signature: "submitDelivery(uint256,bytes32[])",
      args: [String(id), list],
    });
  }
  return recordMined({
    ...shared,
    signature: "submitDelivery(uint256,bytes32,uint32)",
    args: [String(id), variant === "manifest-hash" ? evidenceExport.manifestHash : evidenceExport.root, count],
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[Math.max(0, index)]!;
}

function sample(operation: string, variant: VariantName, count: number, once: () => void) {
  once();
  const samples: number[] = [];
  for (let trial = 0; trial < 20; trial += 1) {
    const start = performance.now();
    once();
    samples.push(performance.now() - start);
  }
  timings.push({
    operation,
    variant,
    artifactCount: count,
    trials: samples.length,
    medianMs: Number(median(samples).toFixed(3)),
    p95Ms: Number(p95(samples).toFixed(3)),
  });
}

function syntheticManifest(count: number) {
  return buildManifest({
    chainId: CHAIN_ID,
    escrowContract: "0x1111111111111111111111111111111111111111",
    escrowId: 1,
    deliveryVersion: 1,
    items: Array.from({ length: count }, (_, index) => ({
      index,
      evidenceType: "evidencebound.file.v1",
      contentHash: hashFileBytes(fileBytes(index)),
      salt: salt(index),
      byteLength: 32,
      storageKey: `time${index}`.padEnd(8, "0"),
    })),
  });
}

function timePreparation(variant: VariantName, count: number) {
  if (SUITE === "small") {
    sample("manifest-and-tree", variant, count, () => buildExport(syntheticManifest(count)));
    return;
  }
  if (variant === "individual-hash") {
    sample("hash-leaves", variant, count, () => manifestLeafHashes(syntheticManifest(count)));
  } else if (variant === "manifest-hash") {
    sample("hash-manifest", variant, count, () => hashManifest(syntheticManifest(count)));
  } else {
    sample("build-merkle-tree", variant, count, () => buildExport(syntheticManifest(count)));
  }
}

function timeOffchainChecks(delivery: Delivery) {
  const binding = {
    chainId: CHAIN_ID,
    escrowContract: delivery.escrow,
    escrowId: delivery.id,
    currentDeliveryVersion: delivery.evidenceExport.leaves[0]?.fields.deliveryVersion ?? 1,
  };
  const count = delivery.evidenceExport.declaredItemCount;
  sample("verify-export", delivery.variant, count, () =>
    verifyExportLeaf({
      evidenceExport: delivery.evidenceExport,
      index: 0,
      artifact: { bytes: fileBytes(0) },
      binding,
    }),
  );
  sample("verify-export-tampered", delivery.variant, count, () =>
    verifyExportLeaf({
      evidenceExport: delivery.evidenceExport,
      index: 0,
      artifact: { bytes: Uint8Array.from([9, 9, 9]) },
      binding,
    }),
  );
  sample("verify-export-missing", delivery.variant, count, () =>
    verifyExportLeaf({
      evidenceExport: delivery.evidenceExport,
      index: 0,
      artifact: {},
      binding,
    }),
  );
}

async function waitForChain() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = spawnSync("cast", ["chain-id", "--rpc-url", RPC], { encoding: "utf8" });
    if (result.status === 0 && result.stdout.trim().startsWith("31337")) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Anvil did not answer on ${RPC}`);
}

function deploy(): Record<VariantName, string> {
  process.env.PRIVATE_KEY = PAYER_KEY;
  process.env.PAYER_ADDRESS = addressOf(PAYER_KEY);
  process.env.MINT_AMOUNT = "1000000000000";
  const payer = addressOf(PAYER_KEY);
  const forged = spawnSync(
    "forge",
    ["script", "script/Deploy.s.sol:Deploy", "--rpc-url", RPC, "--private-key", PAYER_KEY, "--broadcast", "-vv"],
    { encoding: "utf8" },
  );
  const output = `${forged.stdout ?? ""}\n${forged.stderr ?? ""}`;
  if (forged.status !== 0) throw new Error(output.slice(-4000));
  const pick = (label: string) => {
    const line = output.split("\n").find((entry) => entry.includes(label));
    const match = line?.match(/0x[0-9a-fA-F]{40}/);
    if (!match) throw new Error(`Deploy output missing ${label}\n${output.slice(-2500)}`);
    return match[0];
  };
  void payer;
  return {
    "individual-hash": pick("IndividualHashEscrow"),
    "manifest-hash": pick("ManifestHashEscrow"),
    "merkle-root": pick("MerkleRootEscrow"),
  };
}

function submissionCounts(): number[] {
  return SUITE === "full" ? [1, 2, 5, 10, 20, 50, 100] : [1, 5, 10];
}

function statusName(raw: string): string {
  const value = Number(raw);
  return STATUS_NAMES[value] ?? raw;
}

function leafTuple(
  leaf: EvidenceExportLeaf,
  patch?: { escrowId?: string; deliveryVersion?: number; contentHash?: string },
): string {
  const fields = leaf.fields;
  return `(${fields.schemaVersion},${fields.chainId},${fields.escrowContract},${patch?.escrowId ?? fields.escrowId},${patch?.deliveryVersion ?? fields.deliveryVersion},${fields.itemIndex},${fields.evidenceType},${patch?.contentHash ?? fields.contentHash},${fields.salt})`;
}

function oneProofBytes(proof: Hex[]): number {
  return proof.reduce((sum, part) => sum + (part.length - 2) / 2, 0);
}

function traceCall(to: string, signature: string, args: string[]): { decoded: string; gas: number | null } {
  const decoded = tool("cast", ["call", "--rpc-url", RPC, to, signature, ...args]).trim().split(/\s+/)[0] ?? "";
  const traced = spawnSync("cast", ["call", "--debug-trace-call", "--rpc-url", RPC, to, signature, ...args], {
    encoding: "utf8",
  });
  const match = `${traced.stdout ?? ""}\n${traced.stderr ?? ""}`.match(/Gas used:\s*(\d+)/);
  return { decoded, gas: match ? Number(match[1]) : null };
}

function recordCall(input: {
  scenario: string;
  variant: VariantName;
  artifactCount: number;
  deliveryVersion: number;
  functionName: string;
  signature: string;
  args: string[];
  to: string;
  proofBytes: number | null;
  expected: string;
}) {
  let bytes: number | null = null;
  try {
    bytes = calldataBytes(input.signature, input.args);
    const traced = traceCall(input.to, input.signature, input.args);
    const actual = statusName(traced.decoded);
    const pass = actual === input.expected && traced.gas !== null;
    records.push({
      scenario: input.scenario,
      variant: input.variant,
      artifactCount: input.artifactCount,
      deliveryVersion: input.deliveryVersion,
      functionName: input.functionName,
      executionKind: "call",
      gasUsed: traced.gas,
      calldataBytes: bytes,
      manifestBytes: null,
      proofBytes: input.proofBytes,
      txHash: null,
      expected: input.expected,
      actual,
      pass,
      failureReason: pass ? null : `expected ${input.expected}, got ${actual}`,
    });
  } catch (err) {
    records.push({
      scenario: input.scenario,
      variant: input.variant,
      artifactCount: input.artifactCount,
      deliveryVersion: input.deliveryVersion,
      functionName: input.functionName,
      executionKind: "call",
      gasUsed: null,
      calldataBytes: bytes,
      manifestBytes: null,
      proofBytes: input.proofBytes,
      txHash: null,
      expected: input.expected,
      actual: "error",
      pass: false,
      failureReason: err instanceof Error ? err.message.slice(0, 500) : "call failed",
    });
  }
}

function recordOffchain(input: {
  scenario: string;
  variant: VariantName;
  artifactCount: number;
  proofBytes: number | null;
  manifestBytes: number | null;
  expected: string;
  actual: string;
}) {
  const pass = input.actual === input.expected;
  records.push({
    scenario: input.scenario,
    variant: input.variant,
    artifactCount: input.artifactCount,
    deliveryVersion: 1,
    functionName: "verifyExportLeaf",
    executionKind: "off-chain",
    gasUsed: null,
    calldataBytes: null,
    manifestBytes: input.manifestBytes,
    proofBytes: input.proofBytes,
    txHash: null,
    expected: input.expected,
    actual: input.actual,
    pass,
    failureReason: pass ? null : `expected ${input.expected}, got ${input.actual}`,
  });
}

function describeOffchain(status: unknown): string {
  if (status === EvidenceStatus.Valid) return "Valid";
  if (typeof status === "string") return status;
  return statusName(String(status));
}

function verifyDelivery(delivery: Delivery) {
  const leaf = delivery.evidenceExport.leaves[0];
  if (!leaf) return;
  const version = leaf.fields.deliveryVersion;
  const count = delivery.evidenceExport.declaredItemCount;
  const manifestBytes = Buffer.byteLength(canonicalizeManifest(delivery.evidenceExport.manifest));
  const binding = {
    chainId: CHAIN_ID,
    escrowContract: delivery.escrow,
    escrowId: delivery.id,
    currentDeliveryVersion: version,
  };
  const valid = verifyExportLeaf({
    evidenceExport: delivery.evidenceExport,
    index: 0,
    artifact: { bytes: fileBytes(0) },
    binding,
  });
  const tampered = verifyExportLeaf({
    evidenceExport: delivery.evidenceExport,
    index: 0,
    artifact: { bytes: Uint8Array.from([9, 9, 9]) },
    binding,
  });
  const missing = verifyExportLeaf({
    evidenceExport: delivery.evidenceExport,
    index: 0,
    artifact: {},
    binding,
  });
  recordOffchain({
    scenario: "verify-valid",
    variant: delivery.variant,
    artifactCount: count,
    proofBytes: oneProofBytes(leaf.proof),
    manifestBytes,
    expected: "Valid",
    actual: describeOffchain(valid.status),
  });
  recordOffchain({
    scenario: "verify-modified",
    variant: delivery.variant,
    artifactCount: count,
    proofBytes: oneProofBytes(leaf.proof),
    manifestBytes,
    expected: OffchainStatus.ContentHashMismatch,
    actual: describeOffchain(tampered.status),
  });
  recordOffchain({
    scenario: "verify-missing-offchain",
    variant: delivery.variant,
    artifactCount: count,
    proofBytes: oneProofBytes(leaf.proof),
    manifestBytes,
    expected: OffchainStatus.MissingArtifact,
    actual: describeOffchain(missing.status),
  });

  const shared = {
    variant: delivery.variant,
    artifactCount: count,
    deliveryVersion: version,
    to: delivery.escrow,
  };
  if (delivery.variant === "manifest-hash") {
    const signature = "verifyManifestHash(uint256,uint32,bytes32)(uint8)";
    recordCall({
      ...shared,
      scenario: "verify-valid",
      functionName: "verifyManifestHash",
      signature,
      args: [String(delivery.id), String(version), delivery.evidenceExport.manifestHash],
      proofBytes: 0,
      expected: "Valid",
    });
    recordCall({
      ...shared,
      scenario: "verify-modified",
      functionName: "verifyManifestHash",
      signature,
      args: [String(delivery.id), String(version), keccak256Utf8(`${SEED}:tamper:${delivery.id}`)],
      proofBytes: 0,
      expected: "NotMember",
    });
    recordCall({
      ...shared,
      scenario: "verify-wrong-version",
      functionName: "verifyManifestHash",
      signature,
      args: [String(delivery.id), "99", delivery.evidenceExport.manifestHash],
      proofBytes: 0,
      expected: "UnknownDelivery",
    });
    recordCall({
      ...shared,
      scenario: "verify-wrong-escrow",
      functionName: "verifyManifestHash",
      signature,
      args: ["0", String(version), delivery.evidenceExport.manifestHash],
      proofBytes: 0,
      expected: "UnknownEscrow",
    });
    return;
  }

  const signature =
    delivery.variant === "individual-hash"
      ? "verifyEvidence(uint256,(uint16,uint256,address,uint256,uint32,uint32,bytes32,bytes32,bytes32))(uint8)"
      : "verifyEvidence(uint256,(uint16,uint256,address,uint256,uint32,uint32,bytes32,bytes32,bytes32),bytes32[])(uint8)";
  const proofArg = `[${leaf.proof.join(",")}]`;
  const withProof = (tuple: string, proof = proofArg) =>
    delivery.variant === "individual-hash" ? [String(delivery.id), tuple] : [String(delivery.id), tuple, proof];
  recordCall({
    ...shared,
    scenario: "verify-valid",
    functionName: "verifyEvidence",
    signature,
    args: withProof(leafTuple(leaf)),
    proofBytes: delivery.variant === "merkle-root" ? oneProofBytes(leaf.proof) : 0,
    expected: "Valid",
  });
  recordCall({
    ...shared,
    scenario: "verify-modified",
    functionName: "verifyEvidence",
    signature,
    args: withProof(leafTuple(leaf, { contentHash: keccak256Utf8(`${SEED}:tamper:${delivery.id}`) })),
    proofBytes: delivery.variant === "merkle-root" ? oneProofBytes(leaf.proof) : 0,
    expected: "NotMember",
  });
  recordCall({
    ...shared,
    scenario: "verify-wrong-escrow",
    functionName: "verifyEvidence",
    signature,
    args: withProof(leafTuple(leaf, { escrowId: String(delivery.id + 999) })),
    proofBytes: delivery.variant === "merkle-root" ? oneProofBytes(leaf.proof) : 0,
    expected: "WrongEscrow",
  });
  recordCall({
    ...shared,
    scenario: "verify-wrong-version",
    functionName: "verifyEvidence",
    signature,
    args: withProof(leafTuple(leaf, { deliveryVersion: 99 })),
    proofBytes: delivery.variant === "merkle-root" ? oneProofBytes(leaf.proof) : 0,
    expected: "UnknownDelivery",
  });
  if (delivery.variant === "merkle-root") {
    recordCall({
      ...shared,
      scenario: "verify-wrong-proof",
      functionName: "verifyEvidence",
      signature,
      args: withProof(leafTuple(leaf), `[${keccak256Utf8(`${SEED}:wrong-proof`)}]`),
      proofBytes: 32,
      expected: "NotMember",
    });
  }
}

function warpTo(timestamp: number) {
  tool("cast", ["rpc", "anvil_setNextBlockTimestamp", String(timestamp), "--rpc-url", RPC]);
}

function txTimestamp(hash: string): number {
  const block = tool("cast", ["receipt", hash, "--rpc-url", RPC, "--field", "blockNumber"]).split(/\s+/)[0] ?? "";
  return Number(tool("cast", ["block", block, "--rpc-url", RPC, "--field", "timestamp"]).split(/\s+/)[0]);
}

function runRevision(variant: VariantName, escrow: string) {
  const id = openFunded(escrow, variant, "revision-accept");
  submit(escrow, variant, id, buildDelivery(escrow, id, 1, 1), "revision-accept", 1);
  recordMined({
    scenario: "revision-accept",
    variant,
    artifactCount: 1,
    functionName: "requestRevision",
    signature: "requestRevision(uint256,bytes32)",
    args: [String(id), keccak256Utf8(`${SEED}:revision:${variant}`)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  submit(escrow, variant, id, buildDelivery(escrow, id, 1, 2), "revision-accept", 2);
  recordMined({
    scenario: "revision-accept",
    variant,
    artifactCount: 1,
    deliveryVersion: 2,
    functionName: "acceptDelivery",
    signature: "acceptDelivery(uint256)",
    args: [String(id)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario: "revision-accept",
    variant,
    artifactCount: 1,
    deliveryVersion: 2,
    functionName: "withdraw",
    signature: "withdraw(uint256)",
    args: [String(id)],
    to: escrow,
    key: PROVIDER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
}

function runArbitration(variant: VariantName, escrow: string, scenario: string, providerBps: number) {
  const id = openFunded(escrow, variant, scenario);
  submit(escrow, variant, id, buildDelivery(escrow, id, 1), scenario);
  recordMined({
    scenario,
    variant,
    artifactCount: 1,
    functionName: "openDispute",
    signature: "openDispute(uint256,bytes32)",
    args: [String(id), keccak256Utf8(`${SEED}:dispute:${scenario}`)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario,
    variant,
    artifactCount: 1,
    functionName: "resolveDispute",
    signature: "resolveDispute(uint256,uint256)",
    args: [String(id), String(providerBps)],
    to: escrow,
    key: ARBITRATOR_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  const keys = providerBps === 0 ? [PAYER_KEY] : providerBps === 10000 ? [PROVIDER_KEY] : [PROVIDER_KEY, PAYER_KEY];
  for (const key of keys) {
    recordMined({
      scenario,
      variant,
      artifactCount: 1,
      functionName: "withdraw",
      signature: "withdraw(uint256)",
      args: [String(id)],
      to: escrow,
      key,
      manifestBytes: null,
      proofBytes: null,
    });
  }
}

function runMissedDelivery(variant: VariantName, escrow: string) {
  const deadline = now() + 180;
  const id = openFunded(escrow, variant, "missed-delivery", {
    deliveryDeadline: deadline,
    review: "60",
    revision: "60",
  });
  warpTo(deadline + 1);
  recordMined({
    scenario: "missed-delivery",
    variant,
    artifactCount: 0,
    deliveryVersion: 0,
    functionName: "claimMissedDeliveryRefund",
    signature: "claimMissedDeliveryRefund(uint256)",
    args: [String(id)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario: "missed-delivery",
    variant,
    artifactCount: 0,
    deliveryVersion: 0,
    functionName: "withdraw",
    signature: "withdraw(uint256)",
    args: [String(id)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
}

function runReviewTimeout(variant: VariantName, escrow: string) {
  const id = openFunded(escrow, variant, "review-timeout", { review: "60", revision: "60" });
  const submitted = submit(escrow, variant, id, buildDelivery(escrow, id, 1), "review-timeout");
  if (!submitted.txHash) return;
  warpTo(txTimestamp(submitted.txHash) + 60 + 1);
  recordMined({
    scenario: "review-timeout",
    variant,
    artifactCount: 1,
    functionName: "claimReviewTimeout",
    signature: "claimReviewTimeout(uint256)",
    args: [String(id)],
    to: escrow,
    key: PROVIDER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario: "review-timeout",
    variant,
    artifactCount: 1,
    functionName: "withdraw",
    signature: "withdraw(uint256)",
    args: [String(id)],
    to: escrow,
    key: PROVIDER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
}

function runAdversarial(variant: VariantName, escrow: string) {
  const funded = openFunded(escrow, variant, "adversarial-illegal");
  recordMined({
    scenario: "adversarial-illegal",
    variant,
    artifactCount: 0,
    functionName: "acceptDelivery",
    signature: "acceptDelivery(uint256)",
    args: [String(funded)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
    expect: "revert",
    gasLimit: 1_000_000,
  });

  const delivered = openFunded(escrow, variant, "adversarial-unauthorized");
  submit(escrow, variant, delivered, buildDelivery(escrow, delivered, 1), "adversarial-unauthorized");
  recordMined({
    scenario: "adversarial-unauthorized",
    variant,
    artifactCount: 1,
    functionName: "acceptDelivery",
    signature: "acceptDelivery(uint256)",
    args: [String(delivered)],
    to: escrow,
    key: STRANGER_KEY,
    manifestBytes: null,
    proofBytes: null,
    expect: "revert",
    gasLimit: 1_000_000,
  });

  const settled = openFunded(escrow, variant, "adversarial-second-settlement");
  submit(escrow, variant, settled, buildDelivery(escrow, settled, 1), "adversarial-second-settlement");
  recordMined({
    scenario: "adversarial-second-settlement",
    variant,
    artifactCount: 1,
    functionName: "acceptDelivery",
    signature: "acceptDelivery(uint256)",
    args: [String(settled)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario: "adversarial-second-settlement",
    variant,
    artifactCount: 1,
    functionName: "acceptDelivery",
    signature: "acceptDelivery(uint256)",
    args: [String(settled)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
    expect: "revert",
    gasLimit: 1_000_000,
  });

  const withdrawn = openFunded(escrow, variant, "adversarial-second-withdrawal");
  submit(escrow, variant, withdrawn, buildDelivery(escrow, withdrawn, 1), "adversarial-second-withdrawal");
  recordMined({
    scenario: "adversarial-second-withdrawal",
    variant,
    artifactCount: 1,
    functionName: "acceptDelivery",
    signature: "acceptDelivery(uint256)",
    args: [String(withdrawn)],
    to: escrow,
    key: PAYER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario: "adversarial-second-withdrawal",
    variant,
    artifactCount: 1,
    functionName: "withdraw",
    signature: "withdraw(uint256)",
    args: [String(withdrawn)],
    to: escrow,
    key: PROVIDER_KEY,
    manifestBytes: null,
    proofBytes: null,
  });
  recordMined({
    scenario: "adversarial-second-withdrawal",
    variant,
    artifactCount: 1,
    functionName: "withdraw",
    signature: "withdraw(uint256)",
    args: [String(withdrawn)],
    to: escrow,
    key: PROVIDER_KEY,
    manifestBytes: null,
    proofBytes: null,
    expect: "revert",
    gasLimit: 1_000_000,
  });
}

function run() {
  const contracts = deploy();
  const variants = Object.entries(contracts) as Array<[VariantName, string]>;
  for (const count of submissionCounts()) {
    for (const [variant] of variants) timePreparation(variant, count);
    for (const [variant, escrow] of variants) {
      const id = openFunded(escrow, variant, "submission");
      const evidenceExport = buildDelivery(escrow, id, count);
      submit(escrow, variant, id, evidenceExport, "submission");
      deliveries.push({ variant, escrow, id, evidenceExport });
    }
  }

  if (SUITE === "full") {
    for (const delivery of deliveries) {
      timeOffchainChecks(delivery);
      verifyDelivery(delivery);
    }
  }

  for (const [variant, escrow] of variants) {
    const id = openFunded(escrow, variant, "accept");
    submit(escrow, variant, id, buildDelivery(escrow, id, 1), "accept");
    recordMined({
      scenario: "accept",
      variant,
      artifactCount: 1,
      functionName: "acceptDelivery",
      signature: "acceptDelivery(uint256)",
      args: [String(id)],
      to: escrow,
      key: PAYER_KEY,
      manifestBytes: null,
      proofBytes: null,
    });
    recordMined({
      scenario: "accept",
      variant,
      artifactCount: 1,
      functionName: "withdraw",
      signature: "withdraw(uint256)",
      args: [String(id)],
      to: escrow,
      key: PROVIDER_KEY,
      manifestBytes: null,
      proofBytes: null,
    });
  }

  if (SUITE === "small") {
    runArbitration("manifest-hash", contracts["manifest-hash"], "arbitration-split", 5000);
    return;
  }

  for (const [variant, escrow] of variants) {
    runRevision(variant, escrow);
    runArbitration(variant, escrow, "arbitration-refund", 0);
    runArbitration(variant, escrow, "arbitration-payment", 10000);
    runArbitration(variant, escrow, "arbitration-split", 5000);
    runAdversarial(variant, escrow);
  }
  for (const [variant, escrow] of variants) {
    runMissedDelivery(variant, escrow);
    runReviewTimeout(variant, escrow);
  }
}

function writeResults() {
  const gitCommit = tool("git", ["-C", ROOT, "rev-parse", "HEAD"]);
  const dirty = tool("git", ["-C", ROOT, "status", "--porcelain"]).length > 0;
  const forgeVersion = tool("forge", ["--version"]).split("\n")[0] ?? "forge";
  const document = {
    runId: `${SUITE}-${Date.now()}`,
    gitCommit,
    dirty,
    createdAt: new Date().toISOString(),
    suite: SUITE,
    datasetSeed: SEED,
    synthetic: true,
    chainId: CHAIN_ID,
    compiler: { solc: "0.8.38", optimizer: true, optimizerRuns: 200, viaIr: false, evm: "cancun" },
    tools: { forge: forgeVersion, node: process.version },
    note: "Mined gasUsed comes from transaction receipts. Call gas comes from debug_traceCall and is not added to mined gas. Off-chain timings exclude one warmup trial. Artifact bytes are synthetic.",
    records,
    timings,
  };
  const dir = join(ROOT, "experiments/results");
  mkdirSync(join(dir, "raw"), { recursive: true });
  const rawPath = join(dir, "raw", `${document.runId}.json`);
  writeFileSync(rawPath, `${JSON.stringify(document, null, 2)}\n`);
  writeFileSync(join(dir, "latest.json"), `${JSON.stringify(document, null, 2)}\n`);
  const tables = writeTables(document, dir);
  const failed = records.filter((row) => !row.pass).length;
  console.log(`Wrote ${rawPath}`);
  console.log(`Wrote ${tables.measurements}`);
  console.log(`Wrote ${tables.timings}`);
  console.log(`${records.length} rows, ${failed} failed, suite ${SUITE}`);
  if (failed > 0) process.exitCode = 1;
}

let anvil: ChildProcess | undefined;

async function main() {
  anvil = spawn("anvil", ["--host", "127.0.0.1", "--port", "8546", "--chain-id", "31337", "--silent"], {
    stdio: "ignore",
  });
  await waitForChain();
  process.chdir(CONTRACTS);
  run();
  writeResults();
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => {
    anvil?.kill("SIGTERM");
  });
