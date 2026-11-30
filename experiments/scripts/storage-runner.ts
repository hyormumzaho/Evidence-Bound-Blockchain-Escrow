/**
 * Off-chain storage measurements for the three commitment strategies.
 * All three use LocalEvidenceStore. Bytes come from stat() after each write.
 * Import verification reads the export package only. It does not open SQLite.
 * This does not measure work quality, authorship, or when a file was created.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildExport, buildManifest, canonicalizeManifest, keccak256Utf8, parseExportJson, serializeExport } from "../../packages/evidence/src/index.ts";
import type { EvidenceExport, Hex } from "../../packages/shared/src/index.ts";
import { EXPORT_FILE, LocalEvidenceStore, MANIFEST_FILE, PROOFS_FILE, artifactName } from "./local-store.ts";
import {
  assertEvidenceSize,
  hashSyntheticContent,
  isStorageType,
  referenceUrl,
  syntheticBytes,
  STORAGE_TYPE_LABELS,
  type StorageEvidenceType,
} from "./synthetic-evidence.ts";

const suiteArg = process.argv[2];
if (suiteArg !== "smoke" && suiteArg !== "full") throw new Error("Usage: storage-runner.ts smoke|full");
const SUITE = suiteArg;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const RAW = join(ROOT, "experiments/results/raw");
const PLACEHOLDER_CONTRACT = "0x1111111111111111111111111111111111111111";
const STRATEGIES = ["individual-hash", "manifest-hash", "merkle-root"] as const;
type Strategy = (typeof STRATEGIES)[number];

type ItemSpec = { evidenceType: StorageEvidenceType; fileSizeBytes: number };
type BundleSpec = { id: string; items: ItemSpec[] };
type Workloads = {
  generatorVersion: string;
  seed: string;
  synthetic: boolean;
  suites: Record<string, { allowVideo: boolean; warmupTrials: number; measuredTrials: number; bundles: BundleSpec[] }>;
};

type PreparedItem = {
  index: number;
  evidenceType: StorageEvidenceType;
  label: string;
  bytes: Uint8Array;
  url: string;
  contentHash: Hex;
  contentHashMs: number;
  hasBody: boolean;
};

type Prepared = {
  items: PreparedItem[];
  manifestText: string;
  proofText: string | null;
  exportText: string;
};

type Sample = {
  run_id: string;
  git_commit: string;
  dirty_flag: boolean;
  strategy: Strategy;
  bundle_id: string;
  artifact_count: number;
  trial_index: number;
  phase: "warmup" | "trial";
  upload_ms: string;
  stored_bytes_artifacts: number;
  stored_bytes_manifest: number;
  stored_bytes_proofs: number;
  export_package_bytes: number;
  retrieval_ms: string;
  retrieval_success: boolean;
  retrieval_failure_type: string;
  package_build_ms: string;
  import_verify_ms: string;
  import_verify_ok: boolean;
  synthetic: boolean;
};

type ItemRow = {
  run_id: string;
  git_commit: string;
  dirty_flag: boolean;
  bundle_id: string;
  item_index: number;
  evidence_type: string;
  file_size_bytes: number;
  content_hash_ms: string;
  synthetic: boolean;
  seed: string;
};

const workloads = JSON.parse(readFileSync(join(ROOT, "experiments/scenarios/storage-workloads.json"), "utf8")) as Workloads;
const suite = workloads.suites[SUITE];
if (!suite) throw new Error(`Unknown suite ${SUITE}`);
if (SUITE === "smoke" && suite.measuredTrials < 30) throw new Error("Smoke storage timings need at least 30 measured trials");

function tool(bin: string, args: string[]): string {
  const result = spawnSync(bin, args, { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`${bin} ${args.join(" ")}\n${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function csvCell(value: string | number | boolean): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function writeCsv(path: string, header: string[], rows: Array<Record<string, string | number | boolean>>): void {
  const lines = [header.join(",")];
  for (const row of rows) lines.push(header.map((key) => csvCell(row[key] ?? "")).join(","));
  writeFileSync(path, `${lines.join("\n")}\n`);
  console.log(`Wrote ${path}`);
}

function storageKey(seed: string, bundleId: string, index: number): string {
  return keccak256Utf8(`${seed}:storage:${bundleId}:${index}`).slice(2, 34);
}

function prepare(bundle: BundleSpec): Prepared {
  const items: PreparedItem[] = bundle.items.map((spec, index) => {
    if (!isStorageType(spec.evidenceType)) throw new Error(`Unknown evidence type ${spec.evidenceType}`);
    assertEvidenceSize(spec.evidenceType, spec.fileSizeBytes, suite.allowVideo);
    const url = referenceUrl(workloads.seed, bundle.id, index);
    const bytes = spec.evidenceType === "url_reference" ? new Uint8Array() : syntheticBytes(workloads.seed, bundle.id, index, spec.fileSizeBytes);
    const hashed = hashSyntheticContent(spec.evidenceType, bytes, url);
    return {
      index,
      evidenceType: spec.evidenceType,
      label: STORAGE_TYPE_LABELS[spec.evidenceType],
      bytes,
      url,
      contentHash: hashed.contentHash,
      contentHashMs: hashed.contentHashMs,
      hasBody: spec.evidenceType !== "url_reference",
    };
  });
  const manifest = buildManifest({
    chainId: 31337,
    escrowContract: PLACEHOLDER_CONTRACT,
    escrowId: 1,
    deliveryVersion: 1,
    items: items.map((item) => ({
      index: item.index,
      evidenceType: item.label,
      contentHash: item.contentHash,
      salt: keccak256Utf8(`${workloads.seed}:salt:${bundle.id}:${item.index}`),
      byteLength: item.hasBody ? item.bytes.byteLength : item.url.length,
      storageKey: storageKey(workloads.seed, bundle.id, item.index),
    })),
  });
  const evidence = buildExport(manifest);
  const proofText = JSON.stringify(evidence.leaves.map((leaf) => leaf.proof));
  return { items, manifestText: canonicalizeManifest(manifest), proofText, exportText: serializeExport(evidence) };
}

function upload(store: LocalEvidenceStore, strategy: Strategy, bundleId: string, prepared: Prepared): { artifacts: number; manifest: number; proofs: number } {
  let artifacts = 0;
  for (const item of prepared.items) {
    if (!item.hasBody) continue;
    artifacts += store.writeFile(strategy, bundleId, artifactName(item.index), item.bytes);
  }
  const manifest = store.writeFile(strategy, bundleId, MANIFEST_FILE, Buffer.from(prepared.manifestText));
  let proofs = 0;
  if (strategy === "merkle-root") proofs = store.writeFile(strategy, bundleId, PROOFS_FILE, Buffer.from(prepared.proofText ?? ""));
  return { artifacts, manifest, proofs };
}

function retrieve(store: LocalEvidenceStore, strategy: Strategy, bundleId: string, prepared: Prepared): { ok: boolean; failure: string } {
  try {
    const manifest = store.readFile(strategy, bundleId, MANIFEST_FILE);
    if (manifest.byteLength === 0) return { ok: false, failure: "missing_manifest" };
    for (const item of prepared.items) {
      if (!item.hasBody) continue;
      const body = store.readFile(strategy, bundleId, artifactName(item.index));
      if (body.byteLength !== item.bytes.byteLength) return { ok: false, failure: "missing_artifact" };
    }
    if (strategy === "merkle-root") {
      const proofs = store.readFile(strategy, bundleId, PROOFS_FILE);
      if (proofs.byteLength === 0) return { ok: false, failure: "missing_proof" };
    }
    return { ok: true, failure: "none" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("unreachable")) return { ok: false, failure: "unreachable_storage" };
    if (message.includes(MANIFEST_FILE)) return { ok: false, failure: "missing_manifest" };
    if (message.includes(PROOFS_FILE)) return { ok: false, failure: "missing_proof" };
    return { ok: false, failure: "missing_artifact" };
  }
}

function buildPackage(store: LocalEvidenceStore, strategy: Strategy, bundleId: string, prepared: Prepared): number {
  const manifest = JSON.parse(prepared.manifestText) as Parameters<typeof buildExport>[0];
  const evidence: EvidenceExport = buildExport(manifest);
  const text = serializeExport(evidence);
  return store.writeFile(strategy, bundleId, EXPORT_FILE, Buffer.from(text));
}

function importPackage(store: LocalEvidenceStore, strategy: Strategy, bundleId: string): boolean {
  const text = store.readFile(strategy, bundleId, EXPORT_FILE).toString("utf8");
  parseExportJson(text);
  return true;
}

function main(): void {
  const gitCommit = tool("git", ["-C", ROOT, "rev-parse", "HEAD"]);
  const dirty = tool("git", ["-C", ROOT, "status", "--porcelain"]).length > 0;
  const runId = `storage-${SUITE}-${Date.now()}`;
  const store = new LocalEvidenceStore(join(ROOT, "experiments/.scratch", runId));
  const samples: Sample[] = [];
  const itemRows: ItemRow[] = [];

  for (const bundle of suite.bundles) {
    console.log(`prepare ${bundle.id} (${bundle.items.length} items)`);
    const prepared = prepare(bundle);
    for (const item of prepared.items) {
      itemRows.push({
        run_id: runId,
        git_commit: gitCommit,
        dirty_flag: dirty,
        bundle_id: bundle.id,
        item_index: item.index,
        evidence_type: item.label,
        file_size_bytes: item.hasBody ? item.bytes.byteLength : 0,
        content_hash_ms: item.contentHashMs.toFixed(4),
        synthetic: true,
        seed: workloads.seed,
      });
    }
    for (const strategy of STRATEGIES) {
      store.resetDelivery(strategy, bundle.id);
      const rounds = [
        ...Array.from({ length: suite.warmupTrials }, (_, trial) => ({ phase: "warmup" as const, trial })),
        ...Array.from({ length: suite.measuredTrials }, (_, trial) => ({ phase: "trial" as const, trial })),
      ];
      for (const round of rounds) {
        const uploadStarted = performance.now();
        const written = upload(store, strategy, bundle.id, prepared);
        const uploadMs = performance.now() - uploadStarted;
        const retrievalStarted = performance.now();
        const fetched = retrieve(store, strategy, bundle.id, prepared);
        const retrievalMs = performance.now() - retrievalStarted;
        const packageStarted = performance.now();
        const exportBytes = buildPackage(store, strategy, bundle.id, prepared);
        const packageMs = performance.now() - packageStarted;
        const importStarted = performance.now();
        let imported = false;
        try {
          imported = importPackage(store, strategy, bundle.id);
        } catch {
          imported = false;
        }
        const importMs = performance.now() - importStarted;
        if (itemRows.length > 0 && strategy === "individual-hash" && round.phase === "trial" && round.trial === 0) {
          for (const item of prepared.items) {
            const row = itemRows.find((entry) => entry.bundle_id === bundle.id && entry.item_index === item.index);
            if (!row) continue;
            const disk = item.hasBody ? store.sizeOf(strategy, bundle.id, artifactName(item.index)) : 0;
            row.file_size_bytes = disk;
          }
        }
        samples.push({
          run_id: runId,
          git_commit: gitCommit,
          dirty_flag: dirty,
          strategy,
          bundle_id: bundle.id,
          artifact_count: prepared.items.length,
          trial_index: round.trial,
          phase: round.phase,
          upload_ms: uploadMs.toFixed(4),
          stored_bytes_artifacts: written.artifacts,
          stored_bytes_manifest: written.manifest,
          stored_bytes_proofs: written.proofs,
          export_package_bytes: exportBytes,
          retrieval_ms: retrievalMs.toFixed(4),
          retrieval_success: fetched.ok,
          retrieval_failure_type: fetched.failure,
          package_build_ms: packageMs.toFixed(4),
          import_verify_ms: importMs.toFixed(4),
          import_verify_ok: imported,
          synthetic: true,
        });
      }
    }
  }

  mkdirSync(RAW, { recursive: true });
  const sampleHeader = [
    "run_id",
    "git_commit",
    "dirty_flag",
    "strategy",
    "bundle_id",
    "artifact_count",
    "trial_index",
    "phase",
    "upload_ms",
    "stored_bytes_artifacts",
    "stored_bytes_manifest",
    "stored_bytes_proofs",
    "export_package_bytes",
    "retrieval_ms",
    "retrieval_success",
    "retrieval_failure_type",
    "package_build_ms",
    "import_verify_ms",
    "import_verify_ok",
    "synthetic",
  ];
  const itemHeader = ["run_id", "git_commit", "dirty_flag", "bundle_id", "item_index", "evidence_type", "file_size_bytes", "content_hash_ms", "synthetic", "seed"];
  writeCsv(join(RAW, `${runId}.csv`), sampleHeader, samples);
  writeCsv(join(RAW, `${runId}-items.csv`), itemHeader, itemRows);
  const metadata = {
    runId,
    generatorVersion: workloads.generatorVersion,
    command: `pnpm experiment:storage:${SUITE}`,
    createdAt: new Date().toISOString(),
    gitCommit,
    dirty,
    seed: workloads.seed,
    synthetic: true,
    node: process.version,
    store: "LocalEvidenceStore filesystem. The same class is used for individual-hash, manifest-hash, and merkle-root. SQLite is not opened.",
    bytes: "stored_bytes_artifacts, stored_bytes_manifest, stored_bytes_proofs, and export_package_bytes are stat sizes after fsync. Salts are inside the canonical manifest. stored_bytes_proofs is 0 when the strategy does not write a Merkle proof file.",
    timings: "upload_ms writes artifacts, the manifest, and Merkle proofs when that strategy has them. retrieval_ms reads those files back. package_build_ms rebuilds the library export and writes it. import_verify_ms reads only export.json and runs parseExport. Warmup rows are stored. content_hash_ms is one timed library hash per item, excluding byte generation.",
    notMeasured: "Work quality, authorship, ownership, and file creation time.",
    suite: { allowVideo: suite.allowVideo, warmupTrials: suite.warmupTrials, measuredTrials: suite.measuredTrials, bundles: suite.bundles.map((bundle) => bundle.id) },
  };
  writeFileSync(join(RAW, `${runId}-metadata.json`), `${JSON.stringify(metadata, null, 2)}\n`);
  console.log(`Wrote ${join(RAW, `${runId}-metadata.json`)}`);

  const problems: string[] = [];
  for (const row of samples) {
    if (row.phase !== "trial") continue;
    if (!row.retrieval_success || !row.import_verify_ok) problems.push(`${row.strategy} ${row.bundle_id} trial ${row.trial_index}`);
    if (row.strategy === "merkle-root" && row.stored_bytes_proofs <= 0) problems.push(`merkle proofs missing for ${row.bundle_id}`);
    if (row.strategy !== "merkle-root" && row.stored_bytes_proofs !== 0) problems.push(`unexpected proofs for ${row.strategy}`);
  }
  for (const bundle of suite.bundles) {
    for (const [index, spec] of bundle.items.entries()) {
      const row = itemRows.find((entry) => entry.bundle_id === bundle.id && entry.item_index === index);
      const expected = spec.evidenceType === "url_reference" ? 0 : spec.fileSizeBytes;
      if (!row || row.file_size_bytes !== expected) problems.push(`${bundle.id}#${index} disk size ${row?.file_size_bytes} != ${expected}`);
    }
  }
  const artifactSizes = new Map<string, number>();
  for (const row of samples) {
    if (row.phase !== "trial" || row.trial_index !== 0) continue;
    const previous = artifactSizes.get(row.bundle_id);
    if (previous === undefined) artifactSizes.set(row.bundle_id, row.stored_bytes_artifacts);
    else if (previous !== row.stored_bytes_artifacts) problems.push(`${row.bundle_id} artifact bytes differ across strategies`);
  }
  const measured = samples.filter((row) => row.phase === "trial");
  const perConfig = new Map<string, number>();
  for (const row of measured) perConfig.set(`${row.strategy}|${row.bundle_id}`, (perConfig.get(`${row.strategy}|${row.bundle_id}`) ?? 0) + 1);
  for (const [key, count] of perConfig) {
    if (count < 30) problems.push(`${key} has ${count} trials`);
  }
  console.log(`${samples.length} samples, ${itemRows.length} items, ${problems.length} problems, run ${runId}`);
  if (problems.length) {
    console.error(problems.slice(0, 12).join("\n"));
    process.exitCode = 1;
  }
}

main();
