# EvidenceBound paper packet

Use this folder for the paper. It is rebuilt from `experiments/results/raw` by `pnpm experiment:paper`. Edit the raw CSVs only by rerunning a measurement, then run that command again.

These measurements show commitment cost, integrity checks, and off-chain storage cost. They do not show work quality, authorship, ownership, or when a file was first created.

## Open these tables

| Question | File |
| --- | --- |
| Submit gas by strategy and artifact count | `submit-gas.csv` |
| Whole lifecycle gas, including accept, dispute, cancel, and timeout | `lifecycle-gas.csv` |
| Contract deployment gas and bytecode size | `deployment-gas.csv` |
| On-chain verification gas for every item | `verification-gas.csv` |
| Proof bytes and manifest bytes | `proof-bytes.csv` |
| Off-chain hash, proof, and verification time | `timing.csv` |
| Submit gas against file size and file-versus-reference mix | `size-sweep-submit.csv` |
| Settlement and rejected-call outcomes | `correctness.csv` |
| Integrity and availability verdicts by tamper | `verdicts.csv` |
| Off-chain bytes actually stored | `storage-bytes.csv` |
| Upload, retrieval, package, and import time | `storage-time.csv` |
| Synthetic evidence types and one content-hash time per item | `storage-items.csv` |

## Runs used

| Measurement | Run | Recorded | Commit |
| --- | --- | --- | --- |
| On-chain gas | `cost-full-1796062231487` | 2026-11-30 11:11 PM Qyzylorda (UTC+5) | `e351626` |
| Verification, timing, size, correctness | `research-full-1796062291900` | 2026-11-30 11:16 PM Qyzylorda (UTC+5) | `e351626` |
| Off-chain storage | `storage-full-1796062596887` | 2026-11-30 11:18 PM Qyzylorda (UTC+5) | `e351626` |

Storage coverage: full suite.

The working tree was dirty when these runs were recorded, so the commit names the last commit and does not contain every experiment file.

## Measured points

Accept-path `submitDelivery` receipt gas for 32-byte files. Manifest-hash does not prove on-chain item inclusion.

| Artifacts | Individual-hash | Manifest-hash | Merkle-root |
| --- | ---: | ---: | ---: |
| 1 | 80829 | 58034 | 80286 |
| 10 | 289032 | 58034 | 80286 |
| 100 | 2371085 | 58034 | 80286 |

Accept lifecycle, the sum of the mined receipts on that path:

| Artifacts | Individual-hash | Manifest-hash | Merkle-root |
| --- | ---: | ---: | ---: |
| 1 | 560397 | 537534 | 559788 |
| 100 | 2850629 | 537534 | 559788 |

On-chain verification gas is `debug_traceCall` gas. It is not a paid transaction. Individual-hash and Merkle-root are the sum of one call per item. Manifest-hash is one call.

| Artifacts | Individual-hash | Manifest-hash | Merkle-root |
| --- | ---: | ---: | ---: |
| 1 | 33947 | 26905 | 31997 |
| 100 | 3395480 | 26905 | 3737914 |

Off-chain time at 100 artifacts, 32-byte files, all items checked, nearest-rank median in milliseconds:

| Operation | Individual-hash | Manifest-hash | Merkle-root |
| --- | --- | --- | --- |
| Proof generation | 51.6763 (p95 52.5078, n=30) | 3.7257 (p95 4.7321, n=30) | 107.8254 (p95 113.0798, n=30) |
| Verification | 52.5286 (p95 53.7135, n=30) | 2.4814 (p95 2.6876, n=30) | 33.5566 (p95 34.1227, n=30) |

Content hashing is shared across strategies: 0.8452 (p95 0.9560, n=30).

Correctness rows with `pass=true`: 36 of 36.

## How to read the verdict file

`verdicts.csv` keeps `integrity_verdict` and `actual_class` as separate columns. A missing file is `unknown` for integrity. `check_scope` is `all_items` when every item was checked, `subset` when only the first items were checked, and `no_items` when the check had no item to read. Manifest-hash cannot see one modified file on chain, so that on-chain row is `not_verifiable`.

## Figures already drawn from these runs

- `experiments/results/figures/cost-full-1796062231487-submit-gas-vs-count.png`
- `experiments/results/figures/cost-full-1796062231487-accept-lifecycle-gas-vs-count.png`
- `experiments/results/figures/research-full-1796062291900-verification-gas-vs-count.png`
- `experiments/results/figures/research-full-1796062291900-proof-bytes-item0.png`
- `experiments/results/figures/research-full-1796062291900-proof-bytes-all-items.png`
- `experiments/results/figures/research-full-1796062291900-verification-time-vs-count.png`
- `experiments/results/figures/research-full-1796062291900-submit-gas-vs-bytes.png`
- `experiments/results/figures/research-full-1796062291900-correctness.png`

## Leave these out of the paper

- Any `*-smoke-*` cost or research file. The full run of that measurement is already in this folder.
- `experiments/results/latest.json` and `latest.csv`. Those belong to the earlier lifecycle suite.
- `experiments/results/derived/` and `experiments/results/figures/` as data sources. The figures are illustrations of the raw runs named above.
- Hand-edited numbers. Regenerate this folder instead.
