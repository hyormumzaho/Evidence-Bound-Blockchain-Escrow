# Phase 4 — Stage 4.5 Report

**Stage:** Final Research Report and Reproducibility  
**Date:** 2026-11-30  
**Status:** COMPLETE for packaging/docs/command checks — **clean-clone control full campaign not yet executed**  
**Stage 4.4:** skipped (not required for the primary research question)  
**Solidity business logic / frontend features / LLM:** unchanged in this stage

---

## 1. What was implemented

1. Reproducibility audit (git dirty state, secrets, absolute paths, gitignore, lockfiles, Foundry lib pins).
2. Documentation for independent replication (`README.md`, `benchmarks/README.md`, `packages/contracts/README.md`, `docs/THIRD_PARTY.md`).
3. Final technical report: `docs/phase4-final-report.md`.
4. Paper-prep notes: `docs/paper-materials.md`.
5. Verified install/build/test/bench-smoke/figures commands on the current working tree.
6. Prepared **manual** git commit commands (not executed).
7. Documented control full-campaign procedure after a clean commit/clone.

---

## 2. Files created / updated (Stage 4.5)

### Created

- `docs/phase4-final-report.md`
- `docs/paper-materials.md`
- `docs/phase4-stage-4.5-report.md` (this file)
- `docs/THIRD_PARTY.md`
- `packages/contracts/README.md`

### Updated

- `README.md` — clone → install → test → bench → figures path
- `benchmarks/README.md` — canonical stamp + control-run note
- `.gitignore` — ignore `.idea/`, `benchmarks/dist/`
- `docs/phase4-implementation-plan.md` — Stage 4.4 skipped; 4.5 marked

Phase 4 results under `benchmarks/results/` are intended to be committed so GitHub retains raw/processed/figures.

---

## 3. Commands checked (this machine, dirty tree)

| Command | Result |
| --- | --- |
| `pnpm install` | OK |
| `pnpm build:evidence` | OK |
| `pnpm --filter @evidencebound/benchmarks typecheck` | OK |
| `pnpm test:evidence` | **28/28** |
| `forge test --root packages/contracts` | **66/66** |
| `pnpm test:web` | **39/39** |
| `pnpm figures` | OK (validates canonical full stamp) |
| `pnpm bench:smoke` | OK (new smoke stamp `…T17-11-17-037Z`; does not replace full campaign) |

Full `pnpm bench` control rerun from a **clean commit/clone** was **not** executed in Stage 4.5.

---

## 4. Reproducibility status

### What is OK

- No production credentials found; Anvil well-known keys only (documented as local mock).
- No absolute local filesystem paths inside Stage 4.2 result JSON.
- `pnpm-lock.yaml` present; Foundry pins documented (forge-std v1.17.0, OZ contracts v5.7.0).
- Benchmark configs present; results + plot script are repository-relative.
- `.env` patterns gitignored; `.idea/` now ignored.
- LICENSE is MIT.

### Remaining gaps (must disclose)

1. **Stage 4.2 ran with `gitDirty=true`.** Commit hash alone does not reconstruct that dirty tree.
2. **`packages/contracts/lib/` is gitignored** — clones need `forge install` (documented).
3. **Clean git commit + clean clone + full campaign comparison** not yet performed.
4. Therefore: **reproducibility is NOT fully confirmed.**

### Expected tolerances for a future control full run

Do **not** overwrite  
`benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`.

Compare a new timestamped full run against it:

| Metric class | Expectation |
| --- | --- |
| Merkle submit tx gas / calldata shape | Likely identical on Anvil if compiler profile matches |
| Individual submit gas | Should track N; small intrinsic differences possible if commitment hex zero-byte density differs (escrow id / address binding sequence) |
| Verify estimates | Should preserve crossover pattern; absolute values may shift slightly |
| Off-chain ms | Host noise expected; compare medians/trends, not exact equality |
| Analytical storage / proof bytes | Should match formulas / tree depth |

Record any divergence explicitly; do not hide it.

---

## 5. Manual actions for the user

### 5.1 Commit (do not run until you confirm)

Suggested staging for a Phase 4 / research snapshot (adjust if you prefer splitting Phase 3 UI commits):

```bash
# Review first
git status
git diff

# Do NOT add .idea/, .env, packages/contracts/lib/, out/, node_modules/

git add README.md LICENSE .gitignore package.json pnpm-lock.yaml pnpm-workspace.yaml
git add packages/ contracts docs/ benchmarks/ apps/ experiments/
# If git add contracts/ pulls ignored lib/, ensure lib stays untracked.

git status   # confirm no secrets

git commit -m "$(cat <<'EOF'
Add Phase 4 benchmarks, results, figures, and research reports.

Package the Individual vs Merkle measurement campaign, analysis scripts,
and reproducibility documentation for independent local replication.
EOF
)"
```

**This Stage 4.5 run did not execute `git commit` or `git push`.**

### 5.2 Control campaign after a clean tree

```bash
# From a clean clone at the new commit:
pnpm install
cd packages/contracts
forge install foundry-rs/forge-std@v1.17.0 --no-commit
forge install OpenZeppelin/openzeppelin-contracts@v5.7.0 --no-commit
cd ../..
pnpm build:evidence
pnpm test:evidence && forge test --root packages/contracts
pnpm bench          # writes a NEW raw JSON timestamp
pnpm figures    # default stamp is the canonical Stage 4.2 full campaign
```

Then manually diff key columns of the new raw JSON vs the canonical Stage 4.2 file.

---

## 6. Remaining problems

- Clean-clone full reproducibility unproven until §5.2 is done.
- Foundry `lib/` must be installed manually after clone.
- Web Anvil e2e tests require a running local chain for the optional paths (this session had them pass).
- Original measurement dirty-tree caveat remains historical fact.

---

## 7. Readiness for writing a paper

**Ready as a technical measurement package:** methodology, validated tables, figures, paper-materials checklist, limitations.

**Not ready to claim:** bit-perfect rerun from the dirty Stage 4.2 tree; asymptotic proofs; mainnet cost claims.

Next writing step: use `docs/phase4-final-report.md` + `docs/paper-materials.md` (still no automated Related Work).

---

## 8. Verdict

# STAGE 4.5 COMPLETE (packaging)

Final reports and reproducibility documentation are in place. Tests and figure regeneration succeeded on the current tree. Full clean-clone confirmation remains a **manual user step** after commit.
