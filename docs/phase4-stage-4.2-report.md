# Phase 4 — Stage 4.2 Report

**Stage:** Full Measurement Campaign  
**Date:** 2026-11-30  
**Status:** COMPLETE — stop here; await confirmation before Stage 4.3  
**Solidity business logic / `MAX_EVIDENCE_ITEMS`:** unchanged

---

## 1. What was implemented

1. **Off-chain methodology clarification** (documented before the full run) in `docs/phase4-experimental-methodology.md` §5.2:
   - Individual required: content hashing, leaf commitment generation, single-item commitment verification
   - Merkle required: content hashing, leaf commitment generation, tree construction, proof generation, proof verification **without** rebuilding the tree in the verify timer
   - Tree construction on Individual trials kept only as `optional-shared-baseline`
2. Runner updates: separated off-chain timers, Anvil `--hardfork cancun`, full-run validation (14 trials), comparative metrics, CSV export
3. Full campaign: `N ∈ {1,2,4,8,16,32,64}` × both variants = **14** trials
4. Artifacts: raw JSON, processed summary JSON, trials CSV, comparison CSV, config snapshot

---

## 2. Commands run

```bash
pnpm --filter @evidencebound/benchmarks typecheck
pnpm bench
# = pnpm build:evidence && pnpm --filter @evidencebound/benchmarks bench:full
# config: benchmarks/config/default.json
# experimentId: phase4-stage-4.2-full
```

Excluded by contract cap (`MAX_EVIDENCE_ITEMS = 100`): `128`, `256` (recorded in metadata).

---

## 3. Methodology refinements (before measurement)

| Topic | Stage 4.1 | Stage 4.2 |
| --- | --- | --- |
| Commitment timing | Content hash + leaf hash bundled | Split into `contentHashing` and `leafCommitmentGeneration` |
| Merkle verify timing | Rebuild tree + proof + verify in one timer | `proofGeneration` and `singleItemVerification` separate; verify uses a pre-built proof |
| Individual tree build | Measured as shared baseline | Still measured, labeled `optional-shared-baseline` (not required Individual work) |
| Storage footprint | Analytical formula | Explicit `storageFootprintMethod: "analytical"` |
| Anvil EVM | Chain id only | `--hardfork cancun` aligned with `foundry.toml` |

Savings formula used in processed outputs:

`Savings (%) = (Individual − Merkle) / Individual × 100`

---

## 4. Correctness checks

Automated `validateFullCampaign` result:

```text
trial_count=14
sizes=1,2,4,8,16,32,64
all_verify_valid
all_submit_tx_present
no_nan_or_infinite
smoke_not_mixed
evmVersion=cancun
```

Manual confirmation from the run log:

- All 14 `submitDelivery` transactions mined with non-zero `submitTxHash`
- All `verifyEvidence` reads returned `Valid` (`verifyStatus = 0`)
- Smoke artifacts remain under `phase4-stage-4.1-smoke-*`; full under `phase4-stage-4.2-full-*`

---

## 5. Environment (from raw metadata)

| Item | Value |
| --- | --- |
| Captured at | 2026-11-30T16:57:48.714Z |
| Git commit | `99534ea45ce2c4a7954801bcf502dada47040b72` (dirty working tree) |
| Node | v25.9.0 |
| Foundry / Anvil | 1.9.0 |
| solc | 0.8.38 |
| Optimizer | true, 200 runs, `via_ir=false` |
| EVM / hardfork | cancun |
| Chain id | 31337 |
| Seed | `evidencebound-phase4-v1` |
| Host | Darwin 24.6.0 arm64, Apple M4, 16 GiB |

---

## 6. Full measurement tables

Values below are from the Stage 4.2 full run only (not smoke).

### 6.1 On-chain submission and verification

| N | Variant | Tx gas | Intrinsic | Execution | Gas estimate | Verify gas est. | Submit calldata B | Verify calldata B | Proof B | Storage B (analytical) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | individual | 80841 | 21996 | 58845 | 80841 | 33935 | 132 | 324 | 0 | 64 |
| 1 | merkle | 80286 | 21856 | 58430 | 80286 | 31985 | 100 | 388 | 0 | 64 |
| 2 | individual | 103976 | 22508 | 81468 | 103976 | 33947 | 164 | 324 | 0 | 96 |
| 2 | merkle | 80286 | 21856 | 58430 | 80286 | 32754 | 100 | 420 | 32 | 64 |
| 4 | individual | 150246 | 23532 | 126714 | 150246 | 33935 | 228 | 324 | 0 | 160 |
| 4 | merkle | 80286 | 21856 | 58430 | 80286 | 33491 | 100 | 452 | 64 | 64 |
| 8 | individual | 242774 | 25568 | 217206 | 242774 | 33947 | 356 | 324 | 0 | 288 |
| 8 | merkle | 80286 | 21856 | 58430 | 80286 | 34260 | 100 | 484 | 96 | 64 |
| 16 | individual | 427831 | 29640 | 398191 | 427831 | 33923 | 612 | 324 | 0 | 544 |
| 16 | merkle | 80286 | 21856 | 58430 | 80286 | 34983 | 100 | 516 | 128 | 64 |
| 32 | individual | 798005 | 37844 | 760161 | 798005 | 33947 | 1124 | 324 | 0 | 1056 |
| 32 | merkle | 80286 | 21856 | 58430 | 80286 | 35762 | 100 | 548 | 160 | 64 |
| 64 | individual | 1538224 | 54120 | 1484104 | 1538224 | 33947 | 2148 | 324 | 0 | 2080 |
| 64 | merkle | 80286 | 21856 | 58430 | 80286 | 36511 | 100 | 580 | 192 | 64 |

Notes:

- Merkle **submit tx gas is constant** at 80286 across all measured N (root + `declaredCount` only).
- Individual submit gas and calldata grow with N.
- On Anvil in this run, `submitGasEstimate` equaled `submitTransactionGasUsed` for every trial; fields remain separate by methodology.
- Storage bytes are **analytical** slot estimates, not measured DB size.

### 6.2 Off-chain timings (median ms)

| N | Variant | Content hash | Leaf commitments | Tree build | Proof gen | Single-item verify | Tree role |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1 | individual | 0.009541 | 0.302 | 0.360584 | — | 0.254708 | optional-shared-baseline |
| 1 | merkle | 0.008 | 0.27175 | 0.39975 | 0.134791 | 0.129042 | required |
| 2 | individual | 0.016459 | 0.586708 | 0.771666 | — | 0.26625 | optional-shared-baseline |
| 2 | merkle | 0.015917 | 0.544625 | 0.811583 | 0.142083 | 0.148417 | required |
| 4 | individual | 0.028417 | 1.140541 | 1.652709 | — | 0.2835 | optional-shared-baseline |
| 4 | merkle | 0.034666 | 1.161959 | 1.767125 | 0.151667 | 0.138625 | required |
| 8 | individual | 0.059667 | 2.37425 | 3.750375 | — | 0.310667 | optional-shared-baseline |
| 8 | merkle | 0.059791 | 2.846542 | 4.097375 | 0.167625 | 0.164667 | required |
| 16 | individual | 0.12625 | 4.707292 | 6.963458 | — | 0.29175 | optional-shared-baseline |
| 16 | merkle | 0.118 | 4.767792 | 7.0565 | 0.159542 | 0.163 | required |
| 32 | individual | 0.228541 | 9.619791 | 14.181459 | — | 0.294791 | optional-shared-baseline |
| 32 | merkle | 0.239459 | 9.763375 | 14.047125 | 0.162208 | 0.164666 | required |
| 64 | individual | 0.467375 | 19.626833 | 28.040542 | — | 0.286042 | optional-shared-baseline |
| 64 | merkle | 0.47275 | 20.258084 | 29.241709 | 0.174125 | 0.193459 | required |

Raw samples, p95, min, and max are in the raw JSON / trials CSV.

### 6.3 Paired comparison (Individual vs Merkle)

| N | Abs. gas diff (I−M) | Gas savings % | Calldata savings % | Storage savings % (analytical) | Verify gas diff (I−M) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 555 | 0.69 | 24.24 | 0.00 | 1950 |
| 2 | 23690 | 22.78 | 39.02 | 33.33 | 1193 |
| 4 | 69960 | 46.56 | 56.14 | 60.00 | 444 |
| 8 | 162488 | 66.93 | 71.91 | 77.78 | −313 |
| 16 | 347545 | 81.23 | 83.66 | 88.24 | −1060 |
| 32 | 717719 | 89.94 | 91.10 | 93.94 | −1815 |
| 64 | 1457938 | 94.78 | 95.34 | 96.92 | −2564 |

Observed pattern from **these measured values** (not a general claim beyond this setup):

- Merkle submission savings grow with N.
- Single-item **on-chain verify gas estimate** favors Individual once proof depth grows (crossover between N=4 and N=8 in this run).
- At N=1, analytical storage is equal (64 B) because Individual stores length+1 leaf and Merkle stores root+count slots.

---

## 7. Anomalies and limitations

1. **Merkle submit gas flat across N** — expected for root-only submission; not treated as a measurement bug.
2. **Verify-gas crossover** — Merkle verify estimate exceeds Individual from N=8 upward in this campaign; reported as measured, not adjusted.
3. **Small intrinsic-gas differences vs Stage 4.1 smoke for the same N** — leaf calldata bytes depend on live escrow id / contract binding; different trial sequences change commitment hex and EIP-2028 intrinsic gas. Do not merge smoke and full rows.
4. **Off-chain ms noise** — host wall-clock; medians reported; absolute ms are environment-specific (Apple M4).
5. **`submitGasEstimate == submitTransactionGasUsed` on Anvil** here — still stored as distinct fields; may diverge on other clients.
6. **Storage is analytical** — not a measured chain DB footprint.
7. **N=128/256 not measured** — contract cap 100.

---

## 8. Artifact paths

| Kind | Path |
| --- | --- |
| Raw JSON | `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json` |
| Processed summary | `benchmarks/results/processed/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.summary.json` |
| Trials CSV | `benchmarks/results/processed/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.trials.csv` |
| Comparison CSV | `benchmarks/results/processed/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.comparison.csv` |
| Config snapshot | `benchmarks/results/processed/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.config.json` |

Smoke results remain separate under `phase4-stage-4.1-smoke-*`.

---

## 9. Readiness for Stage 4.3

Ready for Stage 4.3 (analysis & figures) using the CSV/JSON above:

- 14/14 trials validated
- Comparative metrics and CSV tables prepared
- No figures generated in Stage 4.2 (by design)

---

## 10. Verdict

# STAGE 4.2 COMPLETE

Full measurement campaign finished with real Anvil results for N=1…64 on both variants. Methodology off-chain separation is documented. No Solidity changes. Stop here.
