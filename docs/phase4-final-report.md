# Phase 4 — Final Technical Research Report

**Project:** EvidenceBound Escrow  
**Question:** How do Individual Hash and Merkle Root evidence representations compare under controlled on-chain and off-chain measurements?  
**Stages covered:** 4.1 infrastructure, 4.2 full campaign, 4.3 analysis/figures; **4.4 skipped**; 4.5 reproducibility packaging  
**This document:** technical report for preparing a paper — not a finished academic article  
**Non-claims:** no novel cryptographic primitive; no Related Work; no fabricated citations

Canonical measurement stamp: `phase4-stage-4.2-full-2026-11-30T16-57-48-714Z`

---

## 1. Research question

Under identical escrow parameters, identical synthetic evidence bytes, identical compiler/EVM settings, and the same local Anvil chain, how do **IndividualHashEscrow** and **MerkleRootEscrow** compare on:

1. Evidence submission cost (gas, calldata)
2. Single-item verification cost (gas estimate)
3. Analytical on-chain evidence storage footprint
4. Merkle proof size
5. Off-chain preparation and verification time

Primary experimental sizes: `N ∈ {1, 2, 4, 8, 16, 32, 64}` (14 trials). `N ∈ {128, 256}` excluded by `MAX_EVIDENCE_ITEMS = 100`.

---

## 2. Compared approaches

| | Individual Hash | Merkle Root |
| --- | --- | --- |
| Submit | `commitments[]` leaf hashes | `root` + `declaredCount` |
| Store | `bytes32[]` length N | one root + count slot |
| Verify | slot equality | `MerkleProof` + proof |
| Shared | Roles, deadlines, settlement, leaf encoding, Foundry profile | Same |

Leaf commitments bind to chain id, escrow contract address, escrow id, delivery version, index, type, content hash, and salt.

---

## 3. Experimental setup

| Item | Value |
| --- | --- |
| Chain | Anvil, chain id 31337, hardfork Cancun |
| solc | 0.8.38 |
| Optimizer | true, 200 runs, `via_ir=false` |
| Foundry | 1.9.0 |
| OZ Contracts | v5.7.0 |
| OZ merkle-tree (JS) | 1.0.8 |
| Seed | `evidencebound-phase4-v1` |
| Artifact bytes / item | 256 |
| Timing | warm-up 3, measured 11 (full) |
| Host (recorded) | Darwin arm64, Apple M4 |

Keys: well-known local Anvil accounts only. MockUSDC only.

---

## 4. Methodology (summary)

Full text: `docs/phase4-experimental-methodology.md`.

- Transaction gas, intrinsic gas, execution gas, and estimates are stored in **separate** fields.
- Storage footprint is **analytical** (`32 + N·32` vs `64`).
- Off-chain ops are separated (content hash, leaf commitments, tree, proof gen, single-item verify). Individual tree timing is optional baseline only.
- Proof verification timing does not rebuild the tree inside the timed section.
- Smoke (`phase4-stage-4.1-smoke-*`) is not mixed into full analysis.

---

## 5. Dataset generation

Deterministic PRNG from fixed seed → file bytes and salts → content hashes → leaves rebound to the live contract address and escrow id after deploy → Evidence Library export → variant-specific submit payload.

---

## 6. Metrics

On-chain: submission tx/intrinsic/execution gas; submit & verify gas estimates; submit/verify calldata; analytical storage; Merkle proof bytes.  
Off-chain: component timings with median, p95, and raw samples.  
Comparisons: absolute gas difference; savings % = `(Individual − Merkle) / Individual × 100`.

---

## 7. Full quantitative results (canonical campaign)

### 7.1 Submission and verification

| N | Variant | Tx gas | Execution | Verify est. | Submit calldata | Proof B | Storage B (analytical) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | individual | 80841 | 58845 | 33935 | 132 | 0 | 64 |
| 1 | merkle | 80286 | 58430 | 31985 | 100 | 0 | 64 |
| 2 | individual | 103976 | 81468 | 33947 | 164 | 0 | 96 |
| 2 | merkle | 80286 | 58430 | 32754 | 100 | 32 | 64 |
| 4 | individual | 150246 | 126714 | 33935 | 228 | 0 | 160 |
| 4 | merkle | 80286 | 58430 | 33491 | 100 | 64 | 64 |
| 8 | individual | 242774 | 217206 | 33947 | 356 | 0 | 288 |
| 8 | merkle | 80286 | 58430 | 34260 | 100 | 96 | 64 |
| 16 | individual | 427831 | 398191 | 33923 | 612 | 0 | 544 |
| 16 | merkle | 80286 | 58430 | 34983 | 100 | 128 | 64 |
| 32 | individual | 798005 | 760161 | 33947 | 1124 | 0 | 1056 |
| 32 | merkle | 80286 | 58430 | 35762 | 100 | 160 | 64 |
| 64 | individual | 1538224 | 1484104 | 33947 | 2148 | 0 | 2080 |
| 64 | merkle | 80286 | 58430 | 36511 | 100 | 192 | 64 |

### 7.2 Paired savings

| N | Gas savings % | Calldata savings % | Storage savings % | Verify gas diff (I−M) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 0.69 | 24.24 | 0.00 | 1950 |
| 2 | 22.78 | 39.02 | 33.33 | 1193 |
| 4 | 46.56 | 56.14 | 60.00 | 444 |
| 8 | 66.93 | 71.91 | 77.78 | −313 |
| 16 | 81.23 | 83.66 | 88.24 | −1060 |
| 32 | 89.94 | 91.10 | 93.94 | −1815 |
| 64 | 94.78 | 95.34 | 96.92 | −2564 |

### 7.3 Off-chain (median ms, abbreviated)

Leaf generation and Merkle tree construction scale up with N (≈0.3 ms → ≈20–29 ms at N=64 for leaf/tree). Single-item off-chain verify stays sub-millisecond to low-ms on the recorded host. Full samples: trials CSV / raw JSON.

---

## 8. Analysis

### Submission gas

Individual grows with N because it stores and validates N commitments and submits larger calldata. Merkle submit stays flat (root + count only) at 80286 gas and 100 B calldata in this campaign — hence 94.78% savings at N=64.

### Verification gas

Individual verify estimates stay ~33.9k. Merkle grows with proof depth; crossover vs Individual between N=4 and N=8.

### Calldata and storage

Individual submit calldata and analytical storage grow with N. Merkle storage analytical footprint stays 64 B; proof bytes grow 0→192.

### Off-chain / proof overhead

Merkle adds required tree construction and proof generation. Individual does not need those for its on-chain path.

### Illustrative break-even (paid on-chain verifies only)

`TotalEstimatedGas = submit_tx_gas + K × verify_gas_estimate`

Not a measured lifecycle cost. Ordinary `eth_call` is unpaid. Break-even K (when Merkle verify is more expensive): N=8→520, N=16→328, N=32→396, N=64→569. For N≤4 Merkle verify is cheaper → no offsetting break-even.

---

## 9. Practical trade-offs

Prefer **Merkle Root** when N is larger and verification is rare or unpaid. Prefer **Individual Hash** for tiny N, many paid on-chain verifies after crossover, or when avoiding tree/proof tooling is valuable.

---

## 10. Threats to validity and limitations

Local Anvil; cap 100; sizes only to 64; one on-chain trial per cell; host-dependent timings; analytical storage; estimate vs tx gas separation; dirty tree at original measurement; `declaredItemCount` unauthenticated; evidence integrity ≠ work quality; Stage 4.4 lifecycle gas not measured.

Reproducibility status: source packaging and command checks done in Stage 4.5; **full clean-clone control campaign not yet user-confirmed** — see Stage 4.5 report.

---

## 11. Reproduction instructions

```bash
pnpm install
cd packages/contracts && forge install foundry-rs/forge-std@v1.17.0 --no-commit \
  && forge install OpenZeppelin/openzeppelin-contracts@v5.7.0 --no-commit && cd ../..
pnpm build:evidence
pnpm test:evidence && forge test --root packages/contracts && pnpm test:web
pnpm --filter @evidencebound/benchmarks typecheck
pnpm bench:smoke
# optional control full run (new timestamp; keep canonical raw JSON):
pnpm bench
python3 -m pip install -r benchmarks/analysis/requirements.txt
pnpm figures
```

---

## 12. Artifact paths

| Artifact | Path |
| --- | --- |
| Methodology | `docs/phase4-experimental-methodology.md` |
| Stage reports | `docs/phase4-stage-4.{1,2,3,5}-report.md` |
| Paper notes | `docs/paper-materials.md` |
| Raw full JSON | `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json` |
| Processed / CSV | `benchmarks/results/processed/phase4-stage-4.2-full-*` |
| Figures | `benchmarks/results/figures/` |
| Plot script | `benchmarks/analysis/plot_figures.py` |
| Config | `benchmarks/config/default.json` |
