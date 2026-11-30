# Reproducibility artifacts (Stage 4.3)

These files support Stage 4.3 reporting for the Stage 4.2 full campaign:

`phase4-stage-4.2-full-2026-11-30T16-57-48-714Z`

## Important limitation

The Stage 4.2 raw metadata recorded:

- `gitCommitHash = 99534ea45ce2c4a7954801bcf502dada47040b72`
- `gitDirty = true`

No pre-experiment source tarball was captured during Stage 4.2. Therefore:

1. The commit hash alone is **not** sufficient to reconstruct the exact dirty tree used at measurement time.
2. Files written here during Stage 4.3 are a **later** snapshot of tracked diffs / current `benchmarks/` sources.
3. **Do not claim** that the Stage 4.3 checksum file is bit-identical to the experiment-time working tree.

Measurement values themselves remain authoritative in:

- `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`
