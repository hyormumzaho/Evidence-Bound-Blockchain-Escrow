# Final Reproducibility Report — EvidenceBound Escrow

**Date:** 2026-11-30  
**Purpose:** Confirm that Phase 1–4 research artifacts can be rebuilt from a clean clone of a fixed Git commit.  
**Git push:** not performed in this verification step.

---

## 1. Verified commit

| Item | Value |
| --- | --- |
| Clean-clone commit | `31fd7d5f00964fb60e0aa482c479bed43d6ead41` |
| Short | `31fd7d5` |
| Message | `Merge origin/main with Phase 4 benchmarks.` |
| Clone path | `/tmp/evidencebound-repro-verify` (temporary; no reuse of host `node_modules` / `out/`) |

Canonical original campaign (unchanged):

`benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`

Control campaign produced in the clean clone (copied into the working tree for archival, **new stamp**):

`benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T17-29-51-512Z.json`

---

## 2. Commands executed (clean clone)

```bash
git clone <repo> /tmp/evidencebound-repro-verify
cd /tmp/evidencebound-repro-verify
git checkout 31fd7d5

pnpm install

cd packages/contracts
forge install foundry-rs/forge-std@v1.17.0 --no-commit
# openzeppelin-contracts@v5.7.0: network forge install hung in this environment;
# completed with a local copy of the same tagged checkout (verified git tag v5.7.0)
forge build
cd ../..

pnpm build:evidence
pnpm test:evidence
forge test --root packages/contracts
pnpm test:web
pnpm --filter @evidencebound/benchmarks typecheck
pnpm bench
python3 benchmarks/analysis/plot_figures.py --stamp phase4-stage-4.2-full-2026-11-30T16-57-48-714Z
python3 benchmarks/analysis/plot_figures.py --stamp phase4-stage-4.2-full-2026-11-30T17-29-51-512Z
```

Confirmed before install: clean clone had **no** `node_modules` and **no** `packages/contracts/out`.

---

## 3. Test results (clean clone)

| Suite | Result |
| --- | --- |
| Evidence Library (Vitest) | **30 passed / 0 failed** |
| Foundry | **95 passed / 0 failed** (8 suites; includes ManifestHashEscrow) |
| Web (Vitest) | **39 passed / 0 failed** |
| Benchmark typecheck | **PASS** |
| Full benchmark campaign | **14/14 trials Valid** |
| Figures (original stamp) | **PASS** |
| Figures (control stamp) | **PASS** |

Notes:

- Optional Anvil-backed web e2e paths **skipped** (no `deployments/31337.json` in a fresh clone without `pnpm deploy:local`). Non-Anvil web tests still passed.
- Total automated tests observed: **164** (30 + 95 + 39). Earlier “133” counts predate ManifestHashEscrow merge.

---

## 4. Control vs original Stage 4.2 comparison

### 4.1 Hard metrics (must match for PASS)

Compared for all 14 trials (`variant`, `N`):

- `submitTransactionGasUsed`
- `submitExecutionGas`
- `verifyGasEstimate`
- `submitCalldataBytes`
- `verifyCalldataBytes`
- `merkleProofBytes`
- `onChainEvidenceStorageBytes`

**Hard mismatches: 0.**

Examples (identical in both runs):

| N | Variant | Tx gas | Exec gas | Verify est. | Submit calldata | Proof B | Storage B |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | individual | 80841 | 58845 | 33935 | 132 | 0 | 64 |
| 1 | merkle | 80286 | 58430 | 31985 | 100 | 0 | 64 |
| 64 | individual | 1538224 | 1484104 | 33947 | 2148 | 0 | 2080 |
| 64 | merkle | 80286 | 58430 | 36511 | 100 | 192 | 64 |

Gas savings at N=64 (control): **94.78060412527695%** (matches original).

Verification crossover preserved:

- N=4: Individual 33935 − Merkle 33491 = **+444** (Individual higher)
- N=8: Individual 33947 − Merkle 34260 = **−313** (Merkle higher)

### 4.2 Soft metrics (wall-clock)

Off-chain median timings differed in **62** component comparisons (expected host/jitter variance). Largest relative median shifts observed were on the order of ~6–11% for some short sub-millisecond/ms operations (e.g. proofGeneration / contentHashing). **No requirement for identical wall-clock values.**

### 4.3 Artifacts

Original stamp was **not** overwritten. Control stamp coexists as a separate file set under `benchmarks/results/{raw,processed}/`.

---

## 5. Final audit checklist

| Check | Status |
| --- | --- |
| README independent-researcher path | Present |
| `pnpm-lock.yaml` present | Yes |
| Foundry pins documented (`forge-std` v1.17.0, OZ v5.7.0) | Yes |
| LICENSE (MIT) | Yes |
| Raw Stage 4.2 data in repo | Yes |
| `pnpm figures` / plot script regenerates plots | Yes (both stamps) |
| Secrets / production keys in tree | None found (Anvil well-known keys only) |
| Critical functional blockers for paper data | None for Individual vs Merkle campaign |

Minor disclosure: `forge install OpenZeppelin/openzeppelin-contracts@v5.7.0` hung on network during this clean-clone session; dependency was completed from a verified local `v5.7.0` checkout. Future clones on a healthy network should prefer the documented `forge install` command.

---

## 6. Reproducibility verdict

# PASS

Rationale:

- Clean clone at fixed commit `31fd7d5` rebuilt Evidence Library and contracts.
- All unit/integration test suites that run without a pre-deployed Anvil passed.
- Full Phase 4 campaign reproduced **identical** on-chain gas, calldata, proof size, analytical storage, savings, and verify-gas crossover versus the original Stage 4.2 artifact.
- Figure generation works for the original and control stamps.
- Original experimental artifacts remain intact.

---

## 7. Remaining non-blockers

1. Optional web Anvil e2e requires local deploy (`pnpm deploy:local`) after Anvil start.  
2. OpenZeppelin `forge install` network flakiness (pins still documented).  
3. Off-chain timings vary by host (documented; not used as hard equality criteria).  
4. Stage 4.2 historically ran on a dirty tree; this clean-clone verification supersedes that concern for commit `31fd7d5`.

---

## 8. Commands for a later GitHub push (manual)

After reviewing the local commit that adds this report (if not yet on remote):

```bash
git status
git log -3 --oneline
git push origin main
```

Do **not** force-push.
