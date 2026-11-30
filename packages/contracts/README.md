# Contracts (Foundry)

Solidity escrow variants, MockUSDC, Foundry tests, and local deploy scripts.

Compiler profile is pinned in `foundry.toml` (solc 0.8.38, optimizer 200, Cancun).

## Foundry libraries

`lib/` is gitignored. After clone, install pinned dependencies:

```bash
cd packages/contracts
forge install foundry-rs/forge-std@v1.17.0 --no-commit
forge install OpenZeppelin/openzeppelin-contracts@v5.7.0 --no-commit
forge build
forge test
```

Versions used for Phase 4 measurements:

| Library | Tag / version |
| --- | --- |
| forge-std | v1.17.0 |
| openzeppelin-contracts | v5.7.0 |

## Notes

- Local Anvil keys only for deploy scripts (`PRIVATE_KEY`, etc.).
- Do not use production wallets or real funds.
