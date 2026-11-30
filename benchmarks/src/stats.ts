import type { TimingConfig, TimingStats } from "./types.js";

export function percentile(sortedAscending: number[], p: number): number {
  if (sortedAscending.length === 0) return 0;
  if (p <= 0) return sortedAscending[0]!;
  if (p >= 100) return sortedAscending[sortedAscending.length - 1]!;
  const rank = (p / 100) * (sortedAscending.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  if (low === high) return sortedAscending[low]!;
  const weight = rank - low;
  return sortedAscending[low]! * (1 - weight) + sortedAscending[high]! * weight;
}

export function summarizeTimings(samplesMs: number[], timing: TimingConfig): TimingStats {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  return {
    samplesMs,
    medianMs: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    minMs: sorted[0] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
    warmupRuns: timing.warmupRuns,
    measuredRuns: timing.measuredRuns,
  };
}

/**
 * Run `fn` with warm-up discarded, then collect measured samples.
 * Uses process.hrtime.bigint for wall-clock nanoseconds → ms.
 */
export async function measureRepeated(
  timing: TimingConfig,
  fn: () => void | Promise<void>,
): Promise<TimingStats> {
  for (let i = 0; i < timing.warmupRuns; i++) {
    await fn();
  }
  const samplesMs: number[] = [];
  for (let i = 0; i < timing.measuredRuns; i++) {
    const start = process.hrtime.bigint();
    await fn();
    const end = process.hrtime.bigint();
    samplesMs.push(Number(end - start) / 1e6);
  }
  return summarizeTimings(samplesMs, timing);
}
