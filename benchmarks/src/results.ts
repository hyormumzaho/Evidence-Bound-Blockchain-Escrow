import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPairComparisons, type PairComparison } from "./compare.js";
import { repoRoot } from "./metadata.js";
import type { ExperimentResultFile, TimingStats, TrialRecord } from "./types.js";

export function resultsDirs() {
  const base = join(repoRoot(), "benchmarks/results");
  return {
    raw: join(base, "raw"),
    processed: join(base, "processed"),
    figures: join(base, "figures"),
  };
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function timingCols(prefix: string, stats: TimingStats | null): Record<string, string | number> {
  if (!stats) {
    return {
      [`${prefix}_median_ms`]: "",
      [`${prefix}_p95_ms`]: "",
      [`${prefix}_min_ms`]: "",
      [`${prefix}_max_ms`]: "",
      [`${prefix}_samples_ms`]: "",
    };
  }
  return {
    [`${prefix}_median_ms`]: stats.medianMs,
    [`${prefix}_p95_ms`]: stats.p95Ms,
    [`${prefix}_min_ms`]: stats.minMs,
    [`${prefix}_max_ms`]: stats.maxMs,
    [`${prefix}_samples_ms`]: stats.samplesMs.join("|"),
  };
}

function trialsToCsv(trials: TrialRecord[]): string {
  const rows = trials.map((t) => ({
    experiment_id: t.experimentId,
    mode: t.mode,
    variant: t.variant,
    n: t.n,
    escrow_id: t.escrowId,
    escrow_contract: t.escrowContract,
    delivery_version: t.deliveryVersion,
    submit_transaction_gas_used: t.gas.submitTransactionGasUsed,
    submit_intrinsic_gas: t.gas.submitIntrinsicGas,
    submit_execution_gas: t.gas.submitExecutionGas,
    submit_gas_estimate: t.gas.submitGasEstimate,
    verify_gas_estimate: t.gas.verifyGasEstimate,
    submit_tx_hash: t.gas.submitTxHash,
    submit_calldata_bytes: t.sizes.submitCalldataBytes,
    verify_calldata_bytes: t.sizes.verifyCalldataBytes,
    merkle_proof_bytes: t.sizes.merkleProofBytes,
    merkle_proof_nodes: t.sizes.merkleProofNodes,
    on_chain_evidence_storage_bytes: t.sizes.onChainEvidenceStorageBytes,
    storage_footprint_method: t.sizes.storageFootprintMethod,
    verify_item_index: t.verifyItemIndex,
    verify_status: t.verifyStatus,
    merkle_tree_construction_role: t.offchain.merkleTreeConstructionRole,
    ...timingCols("content_hashing", t.offchain.contentHashing),
    ...timingCols("leaf_commitment_generation", t.offchain.leafCommitmentGeneration),
    ...timingCols("merkle_tree_construction", t.offchain.merkleTreeConstruction),
    ...timingCols("proof_generation", t.offchain.proofGeneration),
    ...timingCols("single_item_verification", t.offchain.singleItemVerification),
  }));

  const headers = Object.keys(rows[0] ?? { n: 0 });
  const lines = [headers.join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvEscape((row as Record<string, string | number>)[h])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

function comparisonsToCsv(pairs: PairComparison[]): string {
  const headers = [
    "n",
    "individual_submit_tx_gas",
    "merkle_submit_tx_gas",
    "absolute_gas_difference",
    "gas_savings_percent",
    "individual_submit_calldata_bytes",
    "merkle_submit_calldata_bytes",
    "calldata_savings_percent",
    "individual_storage_bytes_analytical",
    "merkle_storage_bytes_analytical",
    "storage_savings_percent",
    "individual_verify_gas_estimate",
    "merkle_verify_gas_estimate",
    "verification_gas_difference",
  ];
  const lines = [headers.join(",")];
  for (const p of pairs) {
    const row = [
      p.n,
      p.individual.gas.submitTransactionGasUsed,
      p.merkle.gas.submitTransactionGasUsed,
      p.absoluteGasDifference,
      p.gasSavingsPercent,
      p.individual.sizes.submitCalldataBytes,
      p.merkle.sizes.submitCalldataBytes,
      p.calldataSavingsPercent,
      p.individual.sizes.onChainEvidenceStorageBytes,
      p.merkle.sizes.onChainEvidenceStorageBytes,
      p.storageSavingsPercent,
      p.individual.gas.verifyGasEstimate,
      p.merkle.gas.verifyGasEstimate,
      p.verificationGasDifference,
    ];
    lines.push(row.map((v) => csvEscape(v)).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function writeRawResult(result: ExperimentResultFile): {
  rawPath: string;
  processedSummaryPath: string;
  trialsCsvPath: string;
  comparisonCsvPath: string;
} {
  const dirs = resultsDirs();
  mkdirSync(dirs.raw, { recursive: true });
  mkdirSync(dirs.processed, { recursive: true });
  mkdirSync(dirs.figures, { recursive: true });

  const stamp = result.metadata.capturedAt.replace(/[:.]/g, "-");
  const baseName = `${result.metadata.experimentId}-${stamp}`;
  const rawPath = join(dirs.raw, `${baseName}.json`);
  writeFileSync(rawPath, `${JSON.stringify(result, null, 2)}\n`, "utf8");

  const pairs =
    result.metadata.mode === "full" ? buildPairComparisons(result.trials) : [];

  const processedSummaryPath = join(dirs.processed, `${baseName}.summary.json`);
  const summary = {
    schema: "evidencebound.benchmark-summary.v1",
    experimentId: result.metadata.experimentId,
    mode: result.metadata.mode,
    capturedAt: result.metadata.capturedAt,
    note:
      result.metadata.mode === "smoke"
        ? "Smoke-test summary only. Not final Phase 4 research results."
        : "Processed summary derived from raw trial records. Storage footprint is analytical.",
    savingsFormula: "Savings (%) = (Individual − Merkle) / Individual × 100",
    environment: {
      gitCommitHash: result.metadata.gitCommitHash,
      nodeVersion: result.metadata.nodeVersion,
      forgeVersion: result.metadata.forgeVersion,
      solidityCompiler: result.metadata.solidityCompiler,
      optimizer: result.metadata.optimizer,
      optimizerRuns: result.metadata.optimizerRuns,
      viaIr: result.metadata.viaIr,
      evmVersion: result.metadata.evmVersion,
      chainId: result.metadata.chainId,
      randomSeed: result.metadata.randomSeed,
      hardware: result.metadata.hardware,
      os: result.metadata.os,
      configPath: result.metadata.configPath,
    },
    trials: result.trials.map((t: TrialRecord) => ({
      variant: t.variant,
      n: t.n,
      submitTransactionGasUsed: t.gas.submitTransactionGasUsed,
      submitIntrinsicGas: t.gas.submitIntrinsicGas,
      submitExecutionGas: t.gas.submitExecutionGas,
      submitGasEstimate: t.gas.submitGasEstimate,
      verifyGasEstimate: t.gas.verifyGasEstimate,
      submitCalldataBytes: t.sizes.submitCalldataBytes,
      verifyCalldataBytes: t.sizes.verifyCalldataBytes,
      merkleProofBytes: t.sizes.merkleProofBytes,
      onChainEvidenceStorageBytes: t.sizes.onChainEvidenceStorageBytes,
      storageFootprintMethod: t.sizes.storageFootprintMethod,
      contentHashingMedianMs: t.offchain.contentHashing.medianMs,
      leafCommitmentGenerationMedianMs: t.offchain.leafCommitmentGeneration.medianMs,
      merkleTreeConstructionMedianMs: t.offchain.merkleTreeConstruction.medianMs,
      merkleTreeConstructionRole: t.offchain.merkleTreeConstructionRole,
      proofGenerationMedianMs: t.offchain.proofGeneration?.medianMs ?? null,
      singleItemVerificationMedianMs: t.offchain.singleItemVerification.medianMs,
      verifyStatus: t.verifyStatus,
      submitTxHash: t.gas.submitTxHash,
    })),
    comparisons: pairs.map((p) => ({
      n: p.n,
      absoluteGasDifference: p.absoluteGasDifference,
      gasSavingsPercent: p.gasSavingsPercent,
      calldataSavingsPercent: p.calldataSavingsPercent,
      storageSavingsPercent: p.storageSavingsPercent,
      verificationGasDifference: p.verificationGasDifference,
    })),
  };
  writeFileSync(processedSummaryPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  const trialsCsvPath = join(dirs.processed, `${baseName}.trials.csv`);
  writeFileSync(trialsCsvPath, trialsToCsv(result.trials), "utf8");

  const comparisonCsvPath = join(dirs.processed, `${baseName}.comparison.csv`);
  writeFileSync(
    comparisonCsvPath,
    pairs.length > 0 ? comparisonsToCsv(pairs) : "n\n",
    "utf8",
  );

  // Copy experiment config snapshot beside processed outputs for Stage 4.3.
  const configSnapshotPath = join(dirs.processed, `${baseName}.config.json`);
  writeFileSync(
    configSnapshotPath,
    `${JSON.stringify(
      {
        experimentId: result.metadata.experimentId,
        mode: result.metadata.mode,
        configPath: result.metadata.configPath,
        supportedSizes: result.metadata.supportedSizes,
        constraints: result.metadata.constraints,
        randomSeed: result.metadata.randomSeed,
        chainId: result.metadata.chainId,
        measurementLabels: result.metadata.measurementLabels,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  return { rawPath, processedSummaryPath, trialsCsvPath, comparisonCsvPath };
}
