# Third-party components

This research prototype relies on the following libraries (see `pnpm-lock.yaml` and Foundry `lib/` pins for exact versions):

| Component | Role |
| --- | --- |
| OpenZeppelin Contracts (Solidity) | ERC-20 helpers, ReentrancyGuard, MerkleProof |
| OpenZeppelin merkle-tree (JS) | StandardMerkleTree leaf/root/proof construction |
| Foundry (forge, anvil, cast, forge-std) | Compile, test, local EVM |
| viem | Typed Ethereum client for benchmarks and web |
| Next.js / React / wagmi / TanStack Query | Local web UI (Phase 3) |
| canonicalize | RFC 8785-style JSON canonicalization (Evidence Library) |
| ethereum-cryptography | Hashing helpers used by the Evidence Library stack |
| Vitest | TypeScript tests |
| Matplotlib | Stage 4.3 figure generation |

License of this repository: MIT (`LICENSE`). Respect upstream licenses of dependencies when redistributing.
