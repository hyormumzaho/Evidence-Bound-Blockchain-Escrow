import type { ExperimentResultFile, TimingStats, TrialRecord } from "./types.js";
import { EvidenceStatus } from "@evidencebound/shared";

function assertFinite(name: string, value: number): void {
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid numeric value for ${name}: ${value}`);
  }
}

function assertTiming(label: string, stats: TimingStats | null, required: boolean): void {
  if (stats === null) {
    if (required) throw new Error(`Missing required timing: ${label}`);
    return;
  }
  if (stats.samplesMs.length !== stats.measuredRuns) {
    throw new Error(
      `${label}: expected ${stats.measuredRuns} samples, got ${stats.samplesMs.length}`,
    );
  }
  for (const [i, sample] of stats.samplesMs.entries()) {
    assertFinite(`${label}.samplesMs[${i}]`, sample);
    if (sample < 0) throw new Error(`${label}.samplesMs[${i}] is negative`);
  }
  assertFinite(`${label}.medianMs`, stats.medianMs);
  assertFinite(`${label}.p95Ms`, stats.p95Ms);
  if (stats.medianMs < 0 || stats.p95Ms < 0) {
    throw new Error(`${label}: negative summary timing`);
  }
}

export function validateFullCampaign(result: ExperimentResultFile): {
  ok: true;
  expectedTrialCount: number;
  checks: string[];
} {
  const checks: string[] = [];
  if (result.metadata.mode !== "full") {
    throw new Error(`Expected mode=full, got ${result.metadata.mode}`);
  }
  if (result.metadata.experimentId.includes("smoke")) {
    throw new Error("Full campaign experimentId must not look like a smoke run");
  }

  const expectedSizes = result.metadata.supportedSizes;
  const expectedVariants = ["individual-hash", "merkle-root"] as const;
  const expectedTrialCount = expectedSizes.length * expectedVariants.length;

  if (result.trials.length !== expectedTrialCount) {
    throw new Error(
      `Expected ${expectedTrialCount} trials, got ${result.trials.length}`,
    );
  }
  checks.push(`trial_count=${result.trials.length}`);

  const seen = new Set<string>();
  for (const trial of result.trials) {
    const key = `${trial.variant}:${trial.n}`;
    if (seen.has(key)) throw new Error(`Duplicate trial ${key}`);
    seen.add(key);

    if (!expectedSizes.includes(trial.n)) {
      throw new Error(`Unexpected size N=${trial.n}`);
    }
    if (trial.mode !== "full") throw new Error(`Trial mode is not full: ${trial.mode}`);
    if (trial.verifyStatus !== EvidenceStatus.Valid) {
      throw new Error(`verifyStatus not Valid for ${key}: ${trial.verifyStatus}`);
    }
    if (!trial.gas.submitTxHash || trial.gas.submitTxHash === "0x") {
      throw new Error(`Missing submitTxHash for ${key}`);
    }

    assertFinite(`${key}.submitTransactionGasUsed`, trial.gas.submitTransactionGasUsed);
    assertFinite(`${key}.submitIntrinsicGas`, trial.gas.submitIntrinsicGas);
    assertFinite(`${key}.submitExecutionGas`, trial.gas.submitExecutionGas);
    assertFinite(`${key}.submitGasEstimate`, trial.gas.submitGasEstimate);
    assertFinite(`${key}.verifyGasEstimate`, trial.gas.verifyGasEstimate);
    if (trial.gas.submitTransactionGasUsed <= 0) {
      throw new Error(`${key}: submitTransactionGasUsed must be > 0`);
    }
    if (trial.gas.submitExecutionGas <= 0) {
      throw new Error(`${key}: submitExecutionGas must be > 0`);
    }
    if (
      trial.gas.submitTransactionGasUsed !==
      trial.gas.submitIntrinsicGas + trial.gas.submitExecutionGas
    ) {
      throw new Error(`${key}: transaction gas != intrinsic + execution`);
    }

    assertFinite(`${key}.submitCalldataBytes`, trial.sizes.submitCalldataBytes);
    assertFinite(`${key}.verifyCalldataBytes`, trial.sizes.verifyCalldataBytes);
    assertFinite(`${key}.onChainEvidenceStorageBytes`, trial.sizes.onChainEvidenceStorageBytes);
    if (trial.sizes.storageFootprintMethod !== "analytical") {
      throw new Error(`${key}: storage footprint must be analytical`);
    }
    if (trial.sizes.submitCalldataBytes <= 0 || trial.sizes.verifyCalldataBytes <= 0) {
      throw new Error(`${key}: calldata sizes must be > 0`);
    }

    if (trial.variant === "individual-hash") {
      if (trial.sizes.merkleProofBytes !== 0 || trial.offchain.proofGeneration !== null) {
        throw new Error(`${key}: individual must not carry merkle proof metrics`);
      }
      if (trial.offchain.merkleTreeConstructionRole !== "optional-shared-baseline") {
        throw new Error(`${key}: expected optional-shared-baseline tree role`);
      }
    } else {
      if (trial.offchain.proofGeneration === null) {
        throw new Error(`${key}: merkle missing proofGeneration timing`);
      }
      if (trial.offchain.merkleTreeConstructionRole !== "required") {
        throw new Error(`${key}: expected required tree role`);
      }
      // N=1 standard tree has empty proof (root == leaf).
      if (trial.n === 1 && trial.sizes.merkleProofBytes !== 0) {
        throw new Error(`${key}: N=1 merkle proof should be empty`);
      }
      if (trial.n > 1 && trial.sizes.merkleProofBytes <= 0) {
        throw new Error(`${key}: expected non-empty merkle proof for N>1`);
      }
    }

    assertTiming(`${key}.contentHashing`, trial.offchain.contentHashing, true);
    assertTiming(`${key}.leafCommitmentGeneration`, trial.offchain.leafCommitmentGeneration, true);
    assertTiming(`${key}.merkleTreeConstruction`, trial.offchain.merkleTreeConstruction, true);
    assertTiming(
      `${key}.proofGeneration`,
      trial.offchain.proofGeneration,
      trial.variant === "merkle-root",
    );
    assertTiming(`${key}.singleItemVerification`, trial.offchain.singleItemVerification, true);
  }

  for (const n of expectedSizes) {
    for (const variant of expectedVariants) {
      if (!seen.has(`${variant}:${n}`)) {
        throw new Error(`Missing trial ${variant} N=${n}`);
      }
    }
  }
  checks.push(`sizes=${expectedSizes.join(",")}`);
  checks.push("all_verify_valid");
  checks.push("all_submit_tx_present");
  checks.push("no_nan_or_infinite");
  checks.push("smoke_not_mixed");

  if (!result.metadata.evmVersion) {
    throw new Error("Missing evmVersion in metadata");
  }
  checks.push(`evmVersion=${result.metadata.evmVersion}`);

  return { ok: true, expectedTrialCount, checks };
}

export function summarizeTrialForLog(trial: TrialRecord): string {
  return `${trial.variant} n=${trial.n} txGas=${trial.gas.submitTransactionGasUsed} verifyEst=${trial.gas.verifyGasEstimate} status=${trial.verifyStatus}`;
}
