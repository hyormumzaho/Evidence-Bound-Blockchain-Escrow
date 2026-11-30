# Phase 4 — Implementation Plan

**Goal:** Measure and analyze Individual Hash vs Merkle Root under the methodology in `docs/phase4-experimental-methodology.md`.  
**Constraint:** Do not change Solidity business logic unless a blocking measurement bug is proven. No LLM features. No optional frontend work.

Prior outline: `docs/implementation-plan.md` § Phase 4; placeholder path historically `experiments/` — Stage 4.1 implements the runnable harness under `benchmarks/` as specified for this phase.

---

## Stage 4.1 — Experimental Methodology and Benchmark Infrastructure

**Status:** In progress / complete when smoke passes and docs exist.

Deliverables:

1. Methodology document with locked metrics, size filter (`MAX_EVIDENCE_ITEMS = 100`), and measurement labels
2. `benchmarks/` package:
   - Config (`default.json`, `smoke.json`)
   - Deterministic dataset generator (fixed seed)
   - Shared runner for both variants
   - `results/raw`, `results/processed`, `results/figures`
   - Machine-readable metadata
   - README with commands
3. Reproducibility capture (compiler, Foundry, Node, deps, optimizer, EVM, chain id, git hash, seed, hardware/OS)
4. Smoke run: `N = 1, 4` × both variants
5. Stage report: `docs/phase4-stage-4.1-report.md`

Stop after Stage 4.1 until explicitly continued.

---

## Stage 4.2 — Full Measurement Campaign

**Status:** COMPLETE (see `docs/phase4-stage-4.2-report.md`).

1. Clarify off-chain metrics (content hash / leaf / tree / proof gen / verify) before measuring
2. Run full supported schedule: `N = 1, 2, 4, 8, 16, 32, 64` for both variants (14 trials)
3. Persist raw JSON + processed summary + CSV; keep smoke and full runs distinguishable by `mode` / `experimentId`
4. Add paired comparative metrics: absolute gas difference, savings %, calldata/storage savings %, verification gas difference
5. Validate correctness (Valid verifies, no NaN, all sizes present)
6. Stage report: `docs/phase4-stage-4.2-report.md`

---

## Stage 4.3 — Analysis and Figures

**Status:** COMPLETE (see `docs/phase4-stage-4.3-report.md`).

1. Scripts that read **only** real raw/processed records (`pnpm figures`)
2. Figures under `benchmarks/results/figures/` (PNG 300 DPI + PDF/SVG)
3. Written analysis of trade-offs without overstating generality
4. Illustrative break-even model for paid on-chain verifies (not measured lifecycle gas)

---

## Stage 4.4 — Lifecycle / Adversarial Cost Spot-Checks

**Status:** SKIPPED. Not required for the primary research question (Individual Hash vs Merkle Root evidence representation costs). Correctness of lifecycle/adversarial paths remains covered by Foundry suites.

---

## Stage 4.5 — Final Research Report and Reproducibility

**Status:** COMPLETE (see `docs/phase4-final-report.md`, `docs/paper-materials.md`, `docs/phase4-stage-4.5-report.md`).

- Technical final report + paper-prep notes
- Reproducibility audit and user-confirmed commit checklist
- Control full-campaign rerun from a clean commit/clone is documented but must be executed by the user after commit

---

## Out of scope for Phase 4

- Protocol changes to raise `MAX_EVIDENCE_ITEMS`
- Public testnet with real funds
- Web UI changes
- LLM features (Phase 5+)
- Replacing OpenZeppelin Standard Merkle Tree
