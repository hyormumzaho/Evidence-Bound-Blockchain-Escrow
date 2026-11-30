import type { TrialRecord, Variant } from "./types.js";

export interface PairComparison {
  n: number;
  individual: TrialRecord;
  merkle: TrialRecord;
  absoluteGasDifference: number;
  gasSavingsPercent: number;
  calldataSavingsPercent: number;
  storageSavingsPercent: number;
  verificationGasDifference: number;
}

/** Savings (%) = (Individual − Merkle) / Individual × 100 */
export function savingsPercent(individual: number, merkle: number): number {
  if (individual === 0) {
    return merkle === 0 ? 0 : Number.NaN;
  }
  return ((individual - merkle) / individual) * 100;
}

export function buildPairComparisons(trials: TrialRecord[]): PairComparison[] {
  const byN = new Map<number, Partial<Record<Variant, TrialRecord>>>();
  for (const trial of trials) {
    const slot = byN.get(trial.n) ?? {};
    slot[trial.variant] = trial;
    byN.set(trial.n, slot);
  }

  const ns = [...byN.keys()].sort((a, b) => a - b);
  const pairs: PairComparison[] = [];
  for (const n of ns) {
    const slot = byN.get(n)!;
    const individual = slot["individual-hash"];
    const merkle = slot["merkle-root"];
    if (!individual || !merkle) {
      throw new Error(`Missing paired trials for N=${n}`);
    }
    pairs.push({
      n,
      individual,
      merkle,
      absoluteGasDifference:
        individual.gas.submitTransactionGasUsed - merkle.gas.submitTransactionGasUsed,
      gasSavingsPercent: savingsPercent(
        individual.gas.submitTransactionGasUsed,
        merkle.gas.submitTransactionGasUsed,
      ),
      calldataSavingsPercent: savingsPercent(
        individual.sizes.submitCalldataBytes,
        merkle.sizes.submitCalldataBytes,
      ),
      storageSavingsPercent: savingsPercent(
        individual.sizes.onChainEvidenceStorageBytes,
        merkle.sizes.onChainEvidenceStorageBytes,
      ),
      verificationGasDifference:
        individual.gas.verifyGasEstimate - merkle.gas.verifyGasEstimate,
    });
  }
  return pairs;
}
