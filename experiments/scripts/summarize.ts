/**
 * Turn a measurement JSON document into CSV tables.
 * The JSON file remains the source of the figures. This script does not invent rows.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

type Row = {
  scenario: string;
  variant: string;
  artifactCount: number;
  deliveryVersion: number;
  functionName: string;
  executionKind: string;
  gasUsed: number | null;
  calldataBytes: number | null;
  manifestBytes: number | null;
  proofBytes: number | null;
  expected: string;
  actual: string;
  pass: boolean;
  failureReason: string | null;
  txHash: string | null;
};

type Timing = {
  operation: string;
  variant: string;
  artifactCount: number;
  trials: number;
  medianMs: number;
  p95Ms: number;
};

export type MeasurementDocument = {
  runId: string;
  records: Row[];
  timings: Timing[];
};

function cell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function table(header: string[], rows: string[][]): string {
  return [header.join(","), ...rows.map((row) => row.map((value) => cell(value)).join(","))].join("\n") + "\n";
}

export function writeTables(document: MeasurementDocument, directory: string): { measurements: string; timings: string } {
  mkdirSync(join(directory, "raw"), { recursive: true });
  const measurements = table(
    [
      "runId",
      "scenario",
      "variant",
      "artifactCount",
      "deliveryVersion",
      "functionName",
      "executionKind",
      "gasUsed",
      "calldataBytes",
      "manifestBytes",
      "proofBytes",
      "expected",
      "actual",
      "pass",
      "failureReason",
      "txHash",
    ],
    document.records.map((row) => [
      document.runId,
      row.scenario,
      row.variant,
      String(row.artifactCount),
      String(row.deliveryVersion),
      row.functionName,
      row.executionKind,
      row.gasUsed === null ? "" : String(row.gasUsed),
      row.calldataBytes === null ? "" : String(row.calldataBytes),
      row.manifestBytes === null ? "" : String(row.manifestBytes),
      row.proofBytes === null ? "" : String(row.proofBytes),
      row.expected,
      row.actual,
      row.pass ? "pass" : "fail",
      row.failureReason ?? "",
      row.txHash ?? "",
    ]),
  );
  const timings = table(
    ["runId", "operation", "variant", "artifactCount", "trials", "medianMs", "p95Ms"],
    document.timings.map((row) => [
      document.runId,
      row.operation,
      row.variant,
      String(row.artifactCount),
      String(row.trials),
      String(row.medianMs),
      String(row.p95Ms),
    ]),
  );
  const measurementsPath = join(directory, "latest.csv");
  const timingsPath = join(directory, "latest-timings.csv");
  writeFileSync(measurementsPath, measurements);
  writeFileSync(timingsPath, timings);
  writeFileSync(join(directory, "raw", `${document.runId}.csv`), measurements);
  writeFileSync(join(directory, "raw", `${document.runId}-timings.csv`), timings);
  return { measurements: measurementsPath, timings: timingsPath };
}

function main() {
  const input = process.argv[2];
  if (!input) {
    console.error("Usage: tsx experiments/scripts/summarize.ts <results.json>");
    process.exitCode = 1;
    return;
  }
  const document = JSON.parse(readFileSync(input, "utf8")) as MeasurementDocument;
  const directory = input.endsWith(`${join("raw", "")}${document.runId}.json`) ? dirname(dirname(input)) : dirname(input);
  const written = writeTables(document, directory);
  console.log(`Wrote ${written.measurements}`);
  console.log(`Wrote ${written.timings}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
