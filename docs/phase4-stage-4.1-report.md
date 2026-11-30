# Phase 4 — Stage 4.1 Report

**Stage:** Experimental Methodology and Benchmark Infrastructure  
**Date:** 2026-11-30  
**Status:** COMPLETE — stop here; await confirmation before Stage 4.2  
**Solidity business logic:** unchanged

---

## 1. What was implemented

1. Locked experimental methodology (`docs/phase4-experimental-methodology.md`) before full campaigns.
2. Phase 4 staged plan (`docs/phase4-implementation-plan.md`).
3. `benchmarks/` workspace package with:
   - Config (`smoke` / `default`)
   - Deterministic seeded dataset generator
   - Shared Anvil+viem runner for Individual Hash and Merkle Root
   - Raw / processed / figures result directories
   - Machine-readable metadata (compiler, Foundry, Node, deps, optimizer, EVM, chain id, git commit, seed, hardware/OS)
   - Separated gas labels: transaction / intrinsic / execution / estimates
   - Off-chain timings with warm-up + median/p95
4. Smoke experiment `N ∈ {1, 4}` × both variants — infrastructure validation only.

**Contract constraint applied:** `MAX_EVIDENCE_ITEMS = 100` → proposed sizes `128` and `256` are excluded from full runs; documented in methodology and metadata.

---

## 2. Files created / touched

### Added

| Path | Role |
| --- | --- |
| `benchmarks/package.json` | `@evidencebound/benchmarks` |
| `benchmarks/tsconfig.json` | TypeScript |
| `benchmarks/README.md` | Run commands |
| `benchmarks/config/default.json` | Full size schedule |
| `benchmarks/config/smoke.json` | Smoke `N=1,4` |
| `benchmarks/src/*.ts` | Config, seed, dataset, footprint, offchain, onchain, metadata, runner, CLI |
| `benchmarks/results/{raw,processed,figures}/` | Output dirs |
| `docs/phase4-experimental-methodology.md` | Locked methods |
| `docs/phase4-implementation-plan.md` | Stage plan |
| `docs/phase4-stage-4.1-report.md` | This report |

### Modified

| Path | Change |
| --- | --- |
| `pnpm-workspace.yaml` | Include `benchmarks`; allow keccak/bufferutil builds |
| `package.json` | `bench:smoke`, `bench` scripts |
| `experiments/README.md` | Point to `benchmarks/` |

Smoke output artifacts (generated, not invented):

- `benchmarks/results/raw/phase4-stage-4.1-smoke-2026-11-30T16-49-37-919Z.json`
- `benchmarks/results/processed/phase4-stage-4.1-smoke-2026-11-30T16-49-37-919Z.summary.json`

---

## 3. How to run

```bash
pnpm install
pnpm bench:smoke    # Stage 4.1 check: N=1,4 both variants
pnpm bench          # Full supported schedule (Stage 4.2)
```

Requires Foundry (`forge`, `anvil`) on `PATH` or `~/.foundry/bin`. Uses local Anvil accounts only.

---

## 4. Smoke test results (infrastructure check only)

**Not final Phase 4 research results.** Single smoke host run to prove the pipeline writes machine-readable records and both variants verify on-chain (`verifyStatus = 0` / Valid).

| Variant | N | submit tx gas | submit execution gas | verify gas estimate | submit calldata B | proof B | storage B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| individual-hash | 1 | 80841 | 58845 | 33935 | 132 | 0 | 64 |
| merkle-root | 1 | 80286 | 58430 | 31985 | 100 | 0 | 64 |
| individual-hash | 4 | 150222 | 126714 | 33935 | 228 | 0 | 160 |
| merkle-root | 4 | 80286 | 58430 | 33491 | 100 | 64 | 64 |

Environment snapshot from the raw file:

- Node `v25.9.0`, pnpm `12.16.1`, Foundry/Anvil `1.9.0`
- solc `0.8.38`, optimizer on / 200 runs, `via_ir=false`, EVM `cancun`, chain id `31337`
- seed `evidencebound-phase4-v1`
- host Darwin arm64, Apple M4

Do not extrapolate smoke medians into Stage 4.2 conclusions.

---

## 5. Limitations and error sources

See methodology §8. Highlights for this stage:

- Anvil gas units ≠ mainnet fee markets
- `eth_estimateGas` kept separate from `receipt.gasUsed`
- Intrinsic gas is EIP-2028-derived, not client-reported
- Submit gas includes shared `_openDelivery` / `_closeDelivery` work
- Off-chain ms are host wall-clock (warm-up + median/p95 mitigate, not eliminate, noise)
- `N > 100` cannot be measured without protocol change

---

## 6. Next: Stage 4.2

1. Run `pnpm bench` for supported sizes `1, 2, 4, 8, 16, 32, 64` on both variants.
2. Keep raw JSON; mark `mode=full`.
3. Build processed tables for Stage 4.3 figures.
4. Still no Solidity protocol changes unless a blocking measurement bug appears.

---

## 7. Verdict

# STAGE 4.1 COMPLETE

Infrastructure runs end-to-end, methodology is fixed, smoke results are stored as JSON, and Solidity escrow logic was not modified.
