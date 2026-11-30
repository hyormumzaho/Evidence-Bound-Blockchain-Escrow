#!/usr/bin/env node
import { resolve } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runBenchmarks } from "./runner.js";

function parseArgs(argv: string[]): { config: string } {
  let config = resolve(dirname(fileURLToPath(import.meta.url)), "../config/default.json");
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--config" && argv[i + 1]) {
      config = resolve(argv[i + 1]!);
      i += 1;
    }
  }
  return { config };
}

async function main(): Promise<void> {
  const { config } = parseArgs(process.argv.slice(2));
  const { rawPath, result, processedSummaryPath, trialsCsvPath, comparisonCsvPath } =
    await runBenchmarks(config);
  console.log(
    JSON.stringify(
      {
        ok: true,
        rawPath,
        processedSummaryPath,
        trialsCsvPath,
        comparisonCsvPath,
        trialCount: result.trials.length,
        mode: result.metadata.mode,
        supportedSizes: result.metadata.supportedSizes,
        excludedSizes: result.metadata.constraints.excludedSizes,
      },
      null,
      2,
    ),
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
