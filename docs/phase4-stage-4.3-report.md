# Phase 4 — Stage 4.3 Report

**Stage:** Analysis and Figures  
**Date:** 2026-11-30  
**Status:** COMPLETE — stop here; do not start Stage 4.4 / 4.5 without confirmation  
**Data source:** Stage 4.2 full campaign only (`phase4-stage-4.2-full-2026-11-30T16-57-48-714Z`)  
**Smoke data:** excluded  
**Solidity / frontend / business logic:** unchanged

---

## 1. Executive summary

Using the validated Stage 4.2 Anvil measurements (14 trials, N = 1…64), Stage 4.3:

1. Re-validated raw JSON ↔ processed summary ↔ CSV consistency and recomputed savings percentages.
2. Generated reproducible academic-style figures (PNG 300 DPI, PDF, SVG) from those files.
3. Documented quantitative trade-offs between Individual Hash and Merkle Root.
4. Computed an **illustrative** break-even model for paid on-chain verification calls.

Measured highlights from Stage 4.2 (not re-measured here):

- Merkle submission transaction gas stayed constant at **80286** for all N.
- Individual submission gas grew from **80841** (N=1) to **1538224** (N=64).
- At N=64, Merkle submission gas savings were **94.78%**.
- On-chain verify-gas estimate crossover occurred between **N=4 and N=8** (Merkle becomes more expensive to verify from N=8).

These seven sizes are empirical observations under the fixed local setup. They do **not** mathematically prove asymptotic complexity.

---

## 2. Data validation

Command:

```bash
pnpm figures
# python3 benchmarks/analysis/plot_figures.py
```

Validation output (`…stage43-validation.json`):

```text
ok=true
csv_trial_count=14
comparisons_recomputed_match_summary
comparisons_recomputed_match_csv
sizes=1,2,4,8,16,32,64
```

Checks performed:

| Check | Result |
| --- | --- |
| Exactly 14 full trials | Pass |
| No smoke rows mixed into analysis stamp | Pass |
| CSV fields match raw JSON gas/size/verify fields | Pass |
| `submitTx = intrinsic + execution` identity | Pass |
| All `verifyStatus = 0` (Valid) | Pass |
| Raw timing samples present | Pass |
| Storage labeled `analytical` | Pass |
| Savings recomputed from source values match summary + comparison CSV | Pass |

Savings formula verified:

`Savings (%) = (Individual − Merkle) / Individual × 100`

### Dirty working tree / reproducibility caveat

Stage 4.2 metadata reports commit `99534ea…` with `gitDirty=true`. No experiment-time source tarball was captured then.

Stage 4.3 stored later helpers under `benchmarks/results/reproducibility/`:

- `…git-status.txt`
- `…tracked.diff`
- `…benchmarks-src.sha256`
- `README.md` explaining the limitation

**Claim not made:** that the Stage 4.3 checksum snapshot is identical to the experiment-time tree. Measurement authority remains the raw JSON result file.

---

## 3. Generated figures

All figures are generated from Stage 4.2 CSV/JSON (no hard-coded measurement tables in the plotter).

Directory: `benchmarks/results/figures/`

| # | Stem | Formats |
| ---: | --- | --- |
| 1 | `01_submission_transaction_gas` | PNG/PDF/SVG |
| 2 | `02_submission_execution_gas` | PNG/PDF/SVG |
| 3 | `03_submission_gas_savings_percent` | PNG/PDF/SVG |
| 4 | `04_single_item_verification_gas_estimate` | PNG/PDF/SVG |
| 5 | `05_submission_calldata_size` | PNG/PDF/SVG |
| 6 | `06_verification_calldata_size` | PNG/PDF/SVG |
| 7 | `07_analytical_storage_footprint` | PNG/PDF/SVG |
| 8 | `08_merkle_proof_size` | PNG/PDF/SVG |
| 9 | `09_offchain_preparation_time` | PNG/PDF/SVG |
| 10 | `10_offchain_single_item_verification_time` | PNG/PDF/SVG |
| 11 | `11_illustrative_break_even_k` | PNG/PDF/SVG (supplementary model) |

Style notes:

- English titles/axis labels
- Consistent colors: Individual Hash `#1f4e79`, Merkle Root `#c45c26`
- Log base-2 x-axis for the power-of-two N schedule
- PNG at 300 DPI
- Off-chain prep shows **separate component medians**; optional Individual tree baseline is **not** included as a required Individual cost
- Medians are not summed into a fake end-to-end process median

Manifest: `benchmarks/results/figures/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.figures-manifest.json`

---

## 4. Quantitative findings

### 4.1 Why Individual Hash submission gas grows with N

`IndividualHashEscrow.submitDelivery` writes an ordered `bytes32[]` of length N, validates non-zero commitments, and emits a bundle commitment over the full array. Measured calldata also grows with N (132 → 2148 bytes). Both storage writes and calldata drive rising transaction/execution gas.

### 4.2 Why Merkle Root submission gas is constant in this experiment

`MerkleRootEscrow.submitDelivery` stores one root and one `declaredCount`. Calldata stayed **100 bytes** for every N. With identical payload shape, Anvil measured the same submission transaction gas **80286** for all N in this campaign.

### 4.3 Why N=64 shows 94.78% submission gas savings

Individual tx gas at N=64 was **1538224**; Merkle was **80286**.

`(1538224 − 80286) / 1538224 × 100 = 94.7806…%` (matches processed comparison CSV).

This is a large submission-side saving because Merkle avoids O(N) on-chain commitment writes.

### 4.4 Why verification gas crossover appears between N=4 and N=8

Measured verify gas estimates:

| N | Individual | Merkle | Diff (I−M) |
| ---: | ---: | ---: | ---: |
| 4 | 33935 | 33491 | +444 |
| 8 | 33947 | 34260 | −313 |

Individual verification is a slot equality check (stable ~33.9k). Merkle verification walks a proof whose length grows with tree height; measured proof bytes: 0,32,64,96,128,160,192 for N=1…64. The extra hashing/calldata cost crosses Individual between N=4 and N=8 **in this dataset**.

### 4.5 Merkle proof size versus N

Measured proof bytes increase stepwise with N on the power-of-two schedule (empty at N=1). Empirically consistent with growing proof depth; seven points do not prove `O(log N)` as a theorem.

### 4.6 Extra off-chain work for Merkle Root

Beyond shared content hashing and leaf hashing, Merkle requires tree construction and proof generation (measured separately). Individual does not need those steps for on-chain submission/verification. Tree construction timed on Individual trials remains an optional shared baseline only.

### 4.7 When Individual Hash may be preferable

- Very small N (submission savings tiny at N=1: 0.69%)
- Many **paid** on-chain single-item verifies after crossover (see break-even)
- Desire to avoid off-chain tree/proof tooling complexity
- Preference for direct on-chain enumeration of stored commitments

### 4.8 When Merkle Root may be preferable

- Larger N, where submission gas/calldata/storage savings dominate
- Few or unpaid verification calls (`eth_call` is unpaid)
- Need to keep on-chain evidence storage near-constant (analytical 64 B for all N here)

---

## 5. Theory versus empirical observations

| Property | Expected sketch | Observed in N=1…64 campaign |
| --- | --- | --- |
| Individual submission | grows with N | Tx/execution gas and calldata increase with N |
| Merkle submission | ~constant in N | Flat 80286 gas; flat 100 B calldata |
| Individual storage | grows with N | Analytical 64…2080 B |
| Merkle storage | ~constant | Analytical 64 B all N |
| Individual verify | ~constant | ~33923–33947 estimate |
| Merkle verify | grows with proof depth | 31985 → 36511; crossover vs Individual at N≥8 |
| Merkle proof size | grows with depth | 0…192 B |

**Non-claim:** seven measured sizes do not constitute a mathematical proof of asymptotic big-O classes.

---

## 6. Illustrative break-even analysis

Model (analytical, not a measured lifecycle):

`TotalEstimatedGas(N, K) = submit_transaction_gas(N) + K × verify_gas_estimate(N)`

Disclaimer: this models **paid on-chain verification**. Ordinary off-chain `eth_call` / estimate calls do **not** charge the user gas. Protocol acceptance does not require on-chain `verifyEvidence`.

Break-even K = smallest integer where Merkle’s submission advantage is offset by higher per-verify cost:

| N | Submission advantage (I−M) | Extra Merkle verify cost / check | Break-even K |
| ---: | ---: | ---: | ---: |
| 1 | 555 | −1950 | none (Merkle verify cheaper) |
| 2 | 23690 | −1193 | none |
| 4 | 69960 | −444 | none |
| 8 | 162488 | 313 | **520** |
| 16 | 347545 | 1060 | **328** |
| 32 | 717719 | 1815 | **396** |
| 64 | 1457938 | 2564 | **569** |

Interpretation: after the verify-cost crossover, Merkle still keeps a large submission advantage; hundreds of **paid** on-chain verifies would be required before the illustrative totals flip. For unpaid `eth_call` verifiers, submission savings remain the dominant on-chain cost difference.

Artifact: `benchmarks/results/processed/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.break-even.json`  
Figure: `11_illustrative_break_even_k.*`

---

## 7. Trade-offs (compact)

| Dimension | Individual Hash | Merkle Root |
| --- | --- | --- |
| Submit gas | Scales up with N | Constant in this experiment |
| Submit calldata | Scales with N | Constant (100 B) |
| Analytical storage | Scales with N | Constant (64 B) |
| On-chain verify estimate | Stable | Grows; exceeds Individual from N=8 |
| Off-chain prep | Hash + leaves | Hash + leaves + tree + proof |
| Proof bytes | 0 | Grows with N |

---

## 8. Threats to validity / limitations

1. Local Anvil environment (not public-network fee markets).
2. `MAX_EVIDENCE_ITEMS = 100`; measured sizes only N=1…64.
3. Single on-chain trial per (variant, N).
4. Off-chain timings are host-dependent (Apple M4 in metadata).
5. Storage footprint is analytical, not DB-measured.
6. Gas estimates and transaction gas are separate metrics (equal on Anvil here, still labeled distinctly).
7. Dirty working tree at measurement time; Stage 4.3 cannot prove bit-identical source reconstruction from commit hash alone.
8. Merkle `declaredItemCount` is not authenticated by the root.
9. Cryptographic evidence integrity does not prove real-world work quality.
10. Break-even model is illustrative for paid verifies only.

---

## 9. Reproduction instructions

```bash
# Requires Stage 4.2 artifacts already present (do not re-bench unless necessary)
python3 -m pip install -r benchmarks/analysis/requirements.txt
pnpm figures
# equivalent:
python3 benchmarks/analysis/plot_figures.py \
  --stamp phase4-stage-4.2-full-2026-11-30T16-57-48-714Z
```

Inputs (full only):

- `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`
- `benchmarks/results/processed/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.{summary.json,trials.csv,comparison.csv}`

---

## 10. Readiness for Phase 4 final report

Ready for Stage 4.5 / Phase 4 final write-up inputs:

- Validated full-campaign data
- Reproducible figures
- Documented trade-offs, limitations, and illustrative break-even

Not done in Stage 4.3 (by design): Stage 4.4 lifecycle/adversarial spot-checks; Phase 4 final report narrative packaging.

---

## 11. Verdict

# STAGE 4.3 COMPLETE

Analysis and figures were produced solely from Stage 4.2 full measurements. Smoke data was not mixed. No Solidity/frontend/LLM changes. Stop here.
