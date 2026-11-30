# EvidenceBound Blockchain Escrow

Local research MVP comparing two on-chain evidence representations for a milestone escrow:

- **IndividualHashEscrow** — stores every evidence leaf hash
- **MerkleRootEscrow** — stores one OpenZeppelin standard Merkle root (+ declared count)

Includes Solidity contracts (Phase 1), Evidence Library (Phase 2), Next.js UI (Phase 3), and Phase 4 benchmarks/figures.

**Mock funds only.** Anvil + MockUSDC — not real money. A valid hash/proof check does not prove work quality.

License: MIT (`LICENSE`). Third-party notes: `docs/THIRD_PARTY.md`.

## Prerequisites

- Node.js 20+ (Phase 4 measurements used Node v25.9.0)
- [pnpm](https://pnpm.io/) (`packageManager: pnpm@12.16.1`)
- [Foundry](https://book.getfoundry.sh/) (`forge`, `anvil`, `cast`) on `PATH`
- Python 3 + Matplotlib (figures only): `python3 -m pip install -r benchmarks/analysis/requirements.txt`

## Install

```bash
pnpm install
pnpm build:evidence

# Foundry libs are gitignored — install pinned versions once:
cd packages/contracts
forge install foundry-rs/forge-std@v1.17.0 --no-commit
forge install OpenZeppelin/openzeppelin-contracts@v5.7.0 --no-commit
forge build
cd ../..
```

## Tests

```bash
pnpm test:evidence          # Evidence Library (Vitest)
pnpm test:contracts         # or: forge test --root packages/contracts
pnpm test:web               # Next.js package tests (Anvil e2e skip if RPC down)
pnpm --filter @evidencebound/benchmarks typecheck
```

## Local app (optional for research replication)

```bash
anvil --chain-id 31337
# other terminal:
export RPC_URL=http://127.0.0.1:8545
export PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
export PAYER_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
pnpm deploy:local
pnpm check:chain
pnpm build:evidence
pnpm dev:web
```

Use **only** Anvil’s well-known local keys. Never production wallets.

## Phase 4 benchmarks

```bash
pnpm bench:smoke            # N=1,4 infrastructure check
pnpm bench                  # full N=1..64 both variants (writes new timestamped raw JSON)
pnpm figures                # validate Stage 4.2 full artifacts + regenerate plots
```

Canonical measured campaign (do not delete):

- Raw: `benchmarks/results/raw/phase4-stage-4.2-full-2026-11-30T16-57-48-714Z.json`
- Processed/CSV: `benchmarks/results/processed/phase4-stage-4.2-full-*`
- Figures: `benchmarks/results/figures/`

Details: `benchmarks/README.md`. Methodology: `docs/phase4-experimental-methodology.md`.

## Research docs

| Doc | Purpose |
| --- | --- |
| `docs/phase4-final-report.md` | Technical final report for Phase 4 |
| `docs/paper-materials.md` | Notes for a future 10–15 page paper |
| `docs/phase4-stage-4.1-report.md` … `4.5` | Stage reports |
| `docs/phase3-final-report.md` | Phase 3 UI summary |

## Independent researcher checklist

1. Clone repository  
2. `pnpm install` + Foundry lib install + `pnpm build:evidence`  
3. Run tests (`pnpm test:evidence`, `forge test --root packages/contracts`, `pnpm test:web`)  
4. Optionally `pnpm bench:smoke` / `pnpm bench` (new runs get new timestamps; keep original raw JSON)  
5. `pnpm figures` to regenerate plots from the canonical full campaign  
6. Read results under `benchmarks/results/` and `docs/phase4-final-report.md`
