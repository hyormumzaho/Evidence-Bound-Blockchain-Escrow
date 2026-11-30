# Phase 3 Final Report

**Date:** 2026-11-17  
**Scope:** Local Next.js MVP against Anvil 31337 — wallet UX, SIWE, evidence submit/export, lifecycle, independent verifier  
**Verdict:** Phase 3 implementation complete for research MVP; confirm DoD manually where noted.

---

## 1. What shipped

| Stage | Deliverable |
| --- | --- |
| 3.1–3.2 | `apps/web` monorepo app, ABIs, chain config, deployments |
| 3.3–3.4 | SQLite, uploads ACL, SIWE sessions |
| 3.5–3.6 | Create escrow, approve, fund, cancel |
| 3.7 | Evidence draft/hash/submit/export via `@evidencebound/evidence` |
| 3.8 | Accept, revision, dispute, resolve, timeouts, withdraw |
| 3.9 | `/verifier` + docs + regression |

Both escrow variants share the same UX: **IndividualHashEscrow** and **MerkleRootEscrow**.

---

## 2. Independent verification (Stage 3.9)

- Input: Stage 3.7 export JSON (+ optional artifacts)  
- Library: `@evidencebound/evidence` only for crypto  
- Chain: public RPC / viem reads  
- **Not** used as authenticity proof: SQLite rows, private upload store, SIWE  

Outcomes: `valid` / `invalid` / `incomplete`, with explicit notes on content, URLs, and `declaredItemCount`.

---

## 3. Test matrix (this session)

| Suite | Result |
| --- | --- |
| Evidence Vitest | 28/28 |
| Web Vitest | 39/39 (includes verifier + Anvil e2e when RPC up) |
| Foundry | 66/66 |
| `pnpm build:evidence` / `pnpm build:web` | OK |

Anvil e2e (when RPC available) covered fund → submit → verify for both variants inside `verifier.test.ts`, plus prior lifecycle/evidence suites.

---

## 4. How to run locally

See root `README.md`:

1. `pnpm install` && `pnpm build:evidence`  
2. `anvil --chain-id 31337`  
3. `pnpm deploy:local` && `pnpm check:chain`  
4. `pnpm dev:web`  
5. MetaMask → SIWE → full lifecycle → `/verifier`

---

## 5. Limitations / deferred

- MetaMask interactive path: manual checklist only (not claimed automated).  
- No production hosting, indexing, or multi-chain.  
- EIP-712 agreement signing deferred (hash still shown).  
- Arbitrator liveness / timeout races are protocol risks, unchanged.  
- Phase 4 / Phase 5 not started.

---

## 6. Definition of Done (plan §20) — status

| Item | Status |
| --- | --- |
| `apps/web` documented for local run | Done (root + app README) |
| Both variants create → accept → withdraw | Automated Anvil e2e; MetaMask manual |
| Revision + dispute demos | Automated Anvil e2e; MetaMask manual |
| Timeout paths | Automated (`evm_increaseTime`) |
| Secure uploads + SIWE | Done |
| Independent verifier + taxonomy | Done |
| Anvil reset / redeploy story | Documented |
| Phase 4 not blocked | Tx hashes retained; scenarios identical |
| Evidence 28 + Foundry 66 | Green |

---

## 7. Stop

Phase 3 coding for the agreed MVP is finished. Awaiting confirmation before Phase 4 or further work.
