# Experiments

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
