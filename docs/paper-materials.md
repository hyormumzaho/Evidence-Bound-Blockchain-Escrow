# Paper preparation materials (not a paper)

Notes for drafting a future **10–15 page** technical paper from Phase 4. No Related Work and no invented citations here.

Canonical data: `phase4-stage-4.2-full-2026-11-30T16-57-48-714Z`

---

## 1. Core quantitative results (measurement-backed)

- Merkle submission tx gas was **constant (80286)** for N=1…64; Individual rose **80841 → 1538224**.
- At N=64, submission gas savings **94.78%**; calldata savings **95.34%**; analytical storage savings **96.92%**.
- On-chain single-item verify estimate crossover: Individual cheaper from **N≥8** in this campaign.
- Merkle proof size grew **0 → 192 bytes** across N=1…64.
- Off-chain Merkle prep adds tree construction and proof generation beyond shared hashing/leaves.

---

## 2. Most informative figures for a 10–15 page paper

From the 11 generated plots, prioritize:

| Priority | Figure | Why |
| ---: | --- | --- |
| 1 | `01_submission_transaction_gas` | Main research trade-off |
| 2 | `03_submission_gas_savings_percent` | Compact savings narrative |
| 3 | `04_single_item_verification_gas_estimate` | Shows verify crossover |
| 4 | `05_submission_calldata_size` | Explains part of gas growth |
| 5 | `07_analytical_storage_footprint` | Storage trade-off (label analytical) |
| 6 | `08_merkle_proof_size` | Proof overhead |
| 7 | `09_offchain_preparation_time` | Off-chain cost of Merkle (components) |

Optional / appendix:

- `02_submission_execution_gas` (supports 01)
- `06_verification_calldata_size` (supports 04)
- `10_offchain_single_item_verification_time` (host-specific)
- `11_illustrative_break_even_k` (model only; strong disclaimer required)

Path: `benchmarks/results/figures/`

---

## 3. Tables to include

1. Experimental parameters (compiler, optimizer, EVM, chain, seed, N set, cap 100).  
2. Full on-chain metrics by N and variant (or condensed + pointer to CSV).  
3. Paired savings table.  
4. Illustrative break-even K table with unpaid-`eth_call` disclaimer.  
5. Optional: off-chain median component times for Merkle required ops.

Source: `docs/phase4-stage-4.2-report.md`, processed CSV/JSON.

---

## 4. Experimental parameters to describe

- Two Solidity variants sharing EscrowBase rules  
- Leaf binding fields and OZ StandardMerkleTree  
- Anvil Cancun, solc 0.8.38, optimizer 200, via_ir false  
- Deterministic seed and artifact size  
- Warm-up / measured-run protocol  
- Separation of tx gas vs estimates  
- Analytical storage formulas  
- Exclusion of N>100  

---

## 5. Claims that are supported

- Under this setup, Merkle submit cost did not grow with N while Individual did.  
- Measured submission savings increase with N, reaching 94.78% at N=64.  
- Measured verify-gas estimate crossover between N=4 and N=8.  
- Proof bytes increased with N on the tested schedule.  
- Merkle requires additional measured off-chain tree/proof work.

---

## 6. Claims that must not be made

- That seven sizes **prove** asymptotic big-O classes.  
- That Anvil gas equals mainnet user cost in currency.  
- That analytical storage equals DB footprint.  
- That `declaredItemCount` is authenticated by the root.  
- That evidence validity proves real-world work quality.  
- That break-even K is an observed lifecycle measurement.  
- Novelty of the hash/tree construction itself.  
- Full bit-reproducibility from dirty-tree Stage 4.2 without a clean control rerun.

---

## 7. Limitations that must be disclosed

Local Anvil; max 100 items; N only to 64; single trial per cell; host-dependent timings; dirty tree at first campaign; Stage 4.4 not run; unpaid vs paid verification distinction.

---

## 8. Paths to data and scripts

| Item | Path |
| --- | --- |
| Raw JSON | `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json` |
| Trials CSV | `benchmarks/results/processed/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.trials.csv` |
| Comparison CSV | `…comparison.csv` |
| Break-even JSON | `…break-even.json` |
| Figures | `benchmarks/results/figures/` |
| Plotter | `benchmarks/analysis/plot_figures.py` |
| Final technical report | `docs/phase4-final-report.md` |
| Methodology | `docs/phase4-experimental-methodology.md` |
