# Experiments

Two measurement paths exist in this repository.

## Phase 4 research harness

Lives in `benchmarks/`. When citing the Phase 4 Individual vs Merkle campaign, use `benchmarks/results/`.

```bash
pnpm bench:smoke
pnpm bench
pnpm figures
```

- Methodology: `docs/phase4-experimental-methodology.md`
- Canonical full campaign: `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`
- Do not invent CSV rows or charts by hand.

## Suite under `experiments/`

`pnpm experiment:small` and `pnpm experiment:full` start a private Anvil on `127.0.0.1:8546`, deploy the three escrow contracts, and write mined-transaction measurements.

```bash
pnpm experiment:small
pnpm experiment:full
```

Small suite: submission at 1, 5, and 10 artifacts for each strategy, plus acceptance and one arbitration split.

Full suite: the same submission counts as the methodology (1, 2, 5, 10, 20, 50, and 100), then the same acceptance path, plus:

- on-chain `eth_call` verification for a valid item, a modified item, the wrong escrow, and the wrong delivery version
- a wrong Merkle proof on the Merkle variant
- off-chain verification of the synthetic bytes, a tampered file, and a missing file
- revision then acceptance
- arbitrator refund, full payment, and a 50/50 split, on every variant
- missed-delivery refund and review-timeout settlement
- adversarial reverts: unauthorized caller, illegal transition, second settlement, second withdrawal

Results:

- `experiments/results/raw/<run-id>.json` keeps each run.
- `experiments/results/latest.json` is the file the web Measurements page reads.
- `experiments/results/latest.csv` and `experiments/results/latest-timings.csv` are the same rows in spreadsheet form. `experiments/scripts/summarize.ts` can rebuild them from a JSON file.

Mined gas values are `gasUsed` from transaction receipts. Verification gas is `debug_traceCall` gas and stays in rows whose `executionKind` is `call`. Do not add call gas to mined gas. Preparation timings are off-chain, with one warmup excluded, and are reported as median and p95 over 20 trials. The artifact bytes are synthetic and labeled as such. Do not add rows by hand.

## Cost runner

`pnpm experiment:cost:smoke` and `pnpm experiment:cost:full` are a separate receipt-gas dataset. They do not overwrite `latest.json`.

```bash
pnpm experiment:cost:smoke
pnpm experiment:cost:full
```

Smoke runs acceptance and one revision at 1 and 5 artifacts, plus cancel and missed delivery once per strategy. Full adds the methodology counts 1, 2, 5, 10, 20, 50, and 100, and the dispute outcomes plus review timeout.

Each strategy scenario reverts to the same post-deploy Anvil snapshot before its first transaction, so token storage and sender nonces start cold for every strategy. Deployment gas and bytecode size are in `experiments/results/raw/<run-id>-deployment.csv`, not in the per-escrow totals. `experiments/analysis/lifecycle_totals.py` sums the raw receipt gas into `experiments/results/derived/<run-id>-lifecycle.csv`.

Manifest-hash does not prove on-chain item inclusion. Compare it with the other two strategies on submission and settlement cost, not on inclusion proofs.

## Research runner

`pnpm experiment:research:smoke` and `pnpm experiment:research:full` collect the remaining measurements. They do not overwrite `latest.json` or the cost-runner files.

```bash
pnpm experiment:research:smoke
pnpm experiment:research:full
```

Smoke uses counts 1 and 5, file sizes 32 and 1024, and 5 measured timing trials. Full uses counts 1, 2, 5, 10, 20, 50, and 100, file sizes 32, 1024, and 65536, and 30 measured trials. Warmup trials are stored and are not used as the reported median or p95.

The raw files are:

- `research-<suite>-<timestamp>-verification.csv` for off-chain checks and `eth_call` checks. Trace gas is one `debug_traceCall` observation per call. The contracts' verify functions are view functions, so there is no paid verification transaction.
- `research-<suite>-<timestamp>-timing-samples.csv` for every warmup and measured trial.
- `research-<suite>-<timestamp>-correctness.csv` for escrow state, claimable amounts, and token-balance deltas.
- `research-<suite>-<timestamp>-size-sweep.csv` for receipt gas across file size and file-versus-reference mix. Each strategy reverts to the same post-deploy snapshot.

K is the first 1 item, the first `min(3, count)` items when that is a different number, and all items when the count is greater than 1. A manifest-hash subset is `not_verifiable` on chain. A missing file is `unknown`, not `invalid`.

`experiments/analysis/build_report.py` reads those raw files plus the newest `cost-full-*.csv`. It writes derived tables and figures labeled with the run id and git commit. Nearest-rank median and p95 describe the stored trials. The script does not fit a threshold.

Timed verification checks the K items. Manifest-hash hashes the manifest once per trial. Individual-hash hashes each checked leaf. Merkle-root checks each checked proof. The timer does not revalidate the whole export on every item.

## Off-chain storage

`pnpm experiment:storage:smoke` and `pnpm experiment:storage:full` measure the files kept off-chain. They do not start Anvil, do not write `latest.json`, and do not open the web app's SQLite database.

```bash
pnpm experiment:storage:smoke
pnpm experiment:storage:full
```

Every strategy uses the same filesystem store. Artifact, manifest, proof, and export sizes are `stat` sizes after the write. Salts are inside the canonical manifest. `stored_bytes_proofs` is the Merkle proof file, and it is 0 for individual-hash and manifest-hash. A URL reference stores no artifact bytes.

Smoke writes small synthetic bundles, including one 100 KB screenshot, and keeps 2 warmup trials plus 30 measured trials. Video is only in the full suite. The generator accepts screenshot 100 KB–3 MB, source archive 1 MB–50 MB, test report 1 KB–500 KB, video 5 MB–100 MB, and exported snapshot 1 KB–3 MB. Bytes are synthetic. The hash does not say who created a file, when it was first created, or whether the work is good.

Raw files:

- `experiments/results/raw/storage-<suite>-<timestamp>.csv` has every warmup and measured trial.
- `storage-<suite>-<timestamp>-items.csv` has `evidence_type`, `file_size_bytes`, and one `content_hash_ms` per item.
- The written bodies stay in `experiments/.scratch/`, which is gitignored.

## Paper packet

`pnpm experiment:paper` reads the newest full cost run, the newest full research run, and the newest storage run from `experiments/results/raw`. It writes `experiments/results/paper/`. Start with `experiments/results/paper/README.md`. That folder is the set of tables for the three-strategy comparison. Smoke cost and research files, `latest.json`, and the figure files are not source data.
