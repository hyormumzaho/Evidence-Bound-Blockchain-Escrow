# Experiments

Two measurement paths exist in this repository:

## Phase 4 research harness (preferred for Individual vs Merkle paper data)

Lives in **`benchmarks/`**.

```bash
pnpm bench:smoke
pnpm bench
pnpm figures
```

- Methodology: `docs/phase4-experimental-methodology.md`
- Canonical full campaign: `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`
- Do not invent CSV rows or charts by hand.

## Suite under `experiments/` (includes ManifestHashEscrow lifecycle runs)

```bash
pnpm experiment:small
pnpm experiment:full
```

These scripts start a private Anvil on `127.0.0.1:8546`, deploy escrow contracts (including Manifest Hash when present), and write mined-transaction measurements.

- `experiments/results/raw/<run-id>.json` — each run
- `experiments/results/latest.json` — consumed by the web Measurements page

Gas values are `gasUsed` from receipts. Off-chain timings use warm-up exclusion with median/p95. Artifact bytes are synthetic and labeled as such.

When citing **Phase 4 Individual vs Merkle** results, use `benchmarks/results/`, not synthetic/lifecycle suites under `experiments/` unless explicitly stated.
