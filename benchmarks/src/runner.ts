import { resolve } from "node:path";
import { EvidenceStatus } from "@evidencebound/shared";
import { loadConfig, resolveSupportedSizes } from "./config.js";
import { buildBoundExport, generateArtifacts } from "./dataset.js";
import { buildSizeMetrics } from "./footprint.js";
import { collectMetadata, repoRoot } from "./metadata.js";
import { ensureForgeBuild, startAnvil } from "./anvil.js";
import { measureOffchain } from "./offchain.js";
import { deploySuite, measureSubmitAndVerify, openFundedEscrow } from "./onchain.js";
import { writeRawResult } from "./results.js";
import { summarizeTrialForLog, validateFullCampaign } from "./validate.js";
import type { ExperimentResultFile, TrialRecord, Variant } from "./types.js";

export async function runBenchmarks(configPath: string): Promise<{
  rawPath: string;
  result: ExperimentResultFile;
  processedSummaryPath: string;
  trialsCsvPath: string;
  comparisonCsvPath: string;
}> {
  const absoluteConfig = resolve(configPath);
  const config = loadConfig(absoluteConfig);
  const constraints = resolveSupportedSizes(config.proposedSizes);

  if (constraints.supportedSizes.length === 0) {
    throw new Error("No supported evidence sizes after applying MAX_EVIDENCE_ITEMS filter");
  }

  console.log(`[bench] experiment=${config.experimentId} mode=${config.mode}`);
  console.log(
    `[bench] sizes supported=${constraints.supportedSizes.join(",")} excluded=${constraints.excludedSizes.join(",") || "(none)"}`,
  );
  console.log(`[bench] forge build…`);
  ensureForgeBuild();

  const metadata = collectMetadata({
    config,
    configPath: absoluteConfig.replace(`${repoRoot()}/`, ""),
    constraints,
  });

  const anvil = await startAnvil(config.anvilPort, config.chainId);
  console.log(
    `[bench] anvil ${anvil.rpcUrl} chainId=${config.chainId} hardfork=${metadata.evmVersion}`,
  );

  const trials: TrialRecord[] = [];

  try {
    const suite = await deploySuite(anvil.rpcUrl, config.chainId);
    console.log(`[bench] deployed individual=${suite.individual} merkle=${suite.merkle}`);

    for (const n of constraints.supportedSizes) {
      const artifacts = generateArtifacts(config.randomSeed, n, config.artifactByteLength);

      for (const variant of config.variants as Variant[]) {
        console.log(`[bench] trial variant=${variant} n=${n}`);

        const { escrowId, escrowContract } = await openFundedEscrow({
          suite,
          variant,
          config,
          nonceSuffix: `${variant}-n${n}`,
        });

        const binding = {
          chainId: config.chainId,
          escrowContract,
          escrowId,
          deliveryVersion: 1,
        };

        const evidenceExport = buildBoundExport(artifacts, binding);
        const offchain = await measureOffchain({
          artifacts,
          binding,
          timing: config.timing,
          verifyItemIndex: config.verifyItemIndex,
          variant,
        });

        const measured = await measureSubmitAndVerify({
          suite,
          variant,
          escrowId,
          escrowContract,
          evidenceExport,
          verifyItemIndex: config.verifyItemIndex,
        });

        if (measured.verifyStatus !== EvidenceStatus.Valid) {
          throw new Error(
            `On-chain verifyEvidence returned ${measured.verifyStatus}, expected Valid (${EvidenceStatus.Valid})`,
          );
        }

        const sizes = buildSizeMetrics({
          variant,
          n,
          submitCalldataBytes: (measured.submitCalldata.length - 2) / 2,
          verifyCalldataBytes: (measured.verifyCalldata.length - 2) / 2,
          proof: measured.proof,
        });

        const trial: TrialRecord = {
          experimentId: config.experimentId,
          mode: config.mode,
          variant,
          n,
          escrowId: escrowId.toString(10),
          escrowContract,
          deliveryVersion: 1,
          sizes,
          gas: measured.gas,
          offchain,
          verifyItemIndex: config.verifyItemIndex,
          verifyStatus: measured.verifyStatus,
        };
        trials.push(trial);
        console.log(`[bench] ok ${summarizeTrialForLog(trial)}`);
      }
    }
  } finally {
    await anvil.stop();
  }

  const result: ExperimentResultFile = {
    schema: "evidencebound.benchmark-result.v1",
    metadata,
    trials,
  };

  if (config.mode === "full") {
    const validation = validateFullCampaign(result);
    console.log(`[bench] validation ok checks=${validation.checks.join(";")}`);
  }

  const paths = writeRawResult(result);
  console.log(`[bench] wrote raw ${paths.rawPath}`);
  console.log(`[bench] wrote summary ${paths.processedSummaryPath}`);
  console.log(`[bench] wrote trials csv ${paths.trialsCsvPath}`);
  console.log(`[bench] wrote comparison csv ${paths.comparisonCsvPath}`);
  console.log(
    `[bench] note: ${config.mode === "smoke" ? "smoke results are infrastructure checks, not final study results" : "full run complete"}`,
  );

  return { result, ...paths };
}
