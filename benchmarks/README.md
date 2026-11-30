# Benchmarks (Phase 4)

Controlled comparison of **IndividualHashEscrow** vs **MerkleRootEscrow** under identical escrow parameters, identical synthetic evidence bytes, and the same local Anvil environment.

Uses `@evidencebound/evidence` for hashing, manifests, leaves, Merkle trees, and submit payloads. Does not reimplement cryptographic helpers.

## Prerequisites

- Node.js + pnpm (workspace)
- Foundry (`forge`, `anvil`) with `packages/contracts/lib` installed (see `packages/contracts/README.md`)
- Python 3 + Matplotlib for figures

Local Anvil accounts only. No production wallets or real funds. Well-known Anvil keys appear in the runner for local deploys only.

## Layout

```text
benchmarks/
  config/default.json     Full schedule (128/256 excluded by MAX_EVIDENCE_ITEMS=100)
  config/smoke.json       Smoke: N = 1, 4
  src/                    Runner, dataset, gas/timing collectors
  analysis/plot_figures.py
  results/raw/            Canonical + any later timestamped JSON
  results/processed/      Summaries, CSV, validation, break-even
  results/figures/        PNG (300 DPI) + PDF/SVG
  results/reproducibility/ Dirty-tree notes (not a bit-identical experiment tarball)
```

## Commands

From repository root:

```bash
pnpm install
pnpm build:evidence
pnpm --filter @evidencebound/benchmarks typecheck
pnpm bench:smoke
pnpm bench
pnpm figures
```

`pnpm bench` writes a **new** timestamped raw file. Keep the canonical Stage 4.2 artifact:

`results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`

Control reruns must not overwrite that file (the runner already uses unique timestamps).

## Contract size limit

`MAX_EVIDENCE_ITEMS = 100`. Supported measured sizes: `1, 2, 4, 8, 16, 32, 64`. Excluded: `128`, `256`.

## Measurement labels

| Field | Meaning |
| --- | --- |
| `submitTransactionGasUsed` | Mined `receipt.gasUsed` |
| `submitIntrinsicGas` | EIP-2028 intrinsic from calldata |
| `submitExecutionGas` | transaction − intrinsic |
| `submitGasEstimate` / `verifyGasEstimate` | `eth_estimateGas` only |
| `onChainEvidenceStorageBytes` | Analytical slot estimate |
| off-chain timings | Separated ops; median + p95 after warm-up |

## Docs

- Methodology: `docs/phase4-experimental-methodology.md`
- Final report: `docs/phase4-final-report.md`
- Paper notes: `docs/paper-materials.md`
