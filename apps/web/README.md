# `@evidencebound/web`

Phase 3 local research UI for EvidenceBound Escrow (through Stage 3.9).

## Features

- Stages 3.2–3.5: ABIs, wagmi, SQLite, SIWE, create escrow  
- Stage 3.6: approve agreement, MockUSDC approve, fund, cancel  
- Stage 3.7: evidence upload, hash, submit, export  
- Stage 3.8: accept / revision / dispute / timeouts / withdraw  
- Stage 3.9: **independent `/verifier`** (no SIWE, no SQLite)

SQLite is **not** payment authority. Verifier never treats DB rows as authenticity proof.

## Local Anvil setup

```bash
# terminal 1
anvil --chain-id 31337

# terminal 2
export RPC_URL=http://127.0.0.1:8545
export PRIVATE_KEY=0x...          # deployer
export PAYER_PRIVATE_KEY=0x...    # receives mint
pnpm deploy:local
pnpm check:chain
pnpm build:evidence
pnpm dev:web
```

Copy `apps/web/.env.example` → `apps/web/.env.local` if needed. See root `README.md` for MetaMask and lifecycle.

### Independent verifier

1. Open `/verifier` (no login).  
2. Paste or upload an export JSON from the escrow room.  
3. Optionally attach file bytes / URL strings for content rehash.  
4. Set RPC URL → **Verify bundle**.  

API: `POST /api/verifier` with `{ exportJson, rpcUrl?, variantHint?, artifacts? }`.

### File ACL (SIWE)

1. `GET /api/auth/nonce?address=0x...` → SIWE message  
2. Sign with MetaMask / viem  
3. `POST /api/auth/verify` `{ message, signature }` → httpOnly `eb_session` cookie  
4. Uploads / private downloads require session + escrow participant role  

## Commands

```bash
pnpm contracts:abis
pnpm check:chain
pnpm build:web
pnpm test:web
pnpm --filter @evidencebound/web dev
pnpm --filter @evidencebound/web data:reset
```

Target chain: Anvil `31337`.
