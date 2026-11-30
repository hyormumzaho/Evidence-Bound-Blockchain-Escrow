# Phase 4 — Experimental Methodology

**Status:** Stage 4.1 baseline + Stage 4.2 off-chain clarification (documented before the full measurement campaign).  
**Scope:** Quantitative comparison of Individual Hash vs Merkle Root evidence representations in EvidenceBound Escrow.  
**Non-claims:** This study does not claim a novel cryptographic primitive. It measures trade-offs of two storage/verification designs that share the same escrow business protocol.

Related prior docs: `docs/research-methodology.md`, `docs/implementation-plan.md` (Phase 4 outline).

---

## 1. Research question

Under identical escrow parameters, identical synthetic evidence bytes, identical compiler/EVM settings, and the same local chain, how do **IndividualHashEscrow** and **MerkleRootEscrow** compare on:

1. Evidence submission cost (gas and calldata)
2. Single-item verification cost (gas estimate for the view call)
3. On-chain evidence storage footprint
4. Merkle proof size (Merkle variant only)
5. Off-chain preparation and verification time

---

## 2. Variants under test

| | IndividualHashEscrow | MerkleRootEscrow |
| --- | --- | --- |
| Submit | `submitDelivery(escrowId, commitments[])` | `submitDelivery(escrowId, root, declaredCount)` |
| Store | Ordered `bytes32[]` leaf hashes | One `bytes32` root + `uint32 declaredItemCount` |
| Verify | `verifyEvidence(escrowId, leaf)` slot compare | `verifyEvidence(escrowId, leaf, proof)` MerkleProof |
| Shared | Roles, states, deadlines, token, settlement, leaf encoding, compiler profile | Same |

Leaf commitments **must** bind to `chainId`, escrow contract address, escrow id, delivery version, item index, evidence type, content hash, and salt (`EvidenceCommitment` / Evidence Library). Benchmarks regenerate leaves after deploy so each variant binds to its own contract address.

---

## 3. Contract constraints (factual)

From `EscrowBase`:

- `MAX_EVIDENCE_ITEMS = 100`
- Empty deliveries rejected
- Both variants reject `count > 100`

**Proposed sizes:** `N ∈ {1, 2, 4, 8, 16, 32, 64, 128, 256}`  

**Supported by both contracts:** `N ∈ {1, 2, 4, 8, 16, 32, 64}`  

**Excluded:** `128`, `256` (exceed `MAX_EVIDENCE_ITEMS`). Exclusion is recorded in experiment metadata; those sizes are not measured.

Optional note: `N = 100` is the absolute on-chain maximum but is outside the power-of-two schedule used for Stage 4.2 scaling curves unless explicitly added later.

---

## 4. Fairness controls

For every paired trial `(variant, N)`:

- Same deterministic artifact bytes and salts (`randomSeed` in config)
- Same escrow economic parameters (amount, deadlines, review/revision windows, template hash)
- Same Anvil chain id (`31337`), same Foundry compiler profile
- Same Evidence Library APIs (`hashFileBytes`, `buildManifest`, `hashEvidenceLeaf`, `buildDeliveryTree`, `toIndividualSubmit` / `toMerkleSubmit`)
- Commitments rebound to the deployed variant contract address and live escrow id before submit
- Local Anvil keys only (no production wallets, no real funds)

Compiler profile (from `packages/contracts/foundry.toml`):

```text
solc 0.8.38
optimizer true
optimizer_runs 200
via_ir false
evm_version cancun
```

---

## 5. Metrics and measurement methods

Methods are fixed **before** Stage 4.2 result interpretation. Do not mix columns.

### 5.1 On-chain / transaction metrics

| Metric | Method | Label |
| --- | --- | --- |
| Evidence submission gas (transaction) | Mined `submitDelivery` → `receipt.gasUsed` | `submitTransactionGasUsed` |
| Intrinsic gas | EIP-2028: `21000 + 4·zeroBytes + 16·nonzeroBytes` of submit calldata | `submitIntrinsicGas` |
| Execution gas (derived) | `submitTransactionGasUsed − submitIntrinsicGas` | `submitExecutionGas` |
| Submission gas estimate | `eth_estimateGas` for `submitDelivery` before mining | `submitGasEstimate` |
| Single evidence verification gas | `eth_estimateGas` for `verifyEvidence` (view) | `verifyGasEstimate` |
| Submit calldata size | `len(encodeFunctionData(submitDelivery…))` bytes | `submitCalldataBytes` |
| Verify calldata size | `len(encodeFunctionData(verifyEvidence…))` bytes | `verifyCalldataBytes` |
| Merkle proof size | `32 × proof.length` bytes (0 for individual) | `merkleProofBytes` |
| On-chain storage footprint | Analytical evidence-specific slots (below) | `onChainEvidenceStorageBytes` |

**Storage footprint formulas (evidence-specific only):**

- Individual: `32 + N·32` (array length slot + `N` commitment slots)
- Merkle: `32 + 32` (root mapping slot + `declaredItemCount` mapping slot)

Shared escrow struct / deadline updates are **not** attributed as evidence-storage differences; they appear inside submission transaction gas for both variants equally in structure (same `_openDelivery` / `_closeDelivery` path).

`verifyEvidence` is a view. Its cost is an **estimate/call**, never added to mined submission gas.

### 5.2 Off-chain timing metrics

Measured with `process.hrtime.bigint` on the runner host.

#### Stage 4.2 clarification (supersedes the coarser Stage 4.1 bundling)

Stage 4.1 recorded a combined “commitment generation” and an “off-chain verification” that rebuilt the Merkle tree inside the timed verification window. Stage 4.2 separates operations so Individual Hash and Merkle Root workloads are not conflated.

**Individual Hash (required operations):**

| Metric | Workload |
| --- | --- |
| Content hashing | `hashFileBytes` for all `N` artifacts |
| Leaf commitment generation | `buildLeafFields` + `hashEvidenceLeaf` for all `N` (content hashes fixed) |
| Single-item commitment verification | Recompute leaf hash for `verifyItemIndex` and compare to the expected commitment |

**Merkle Root (required operations):**

| Metric | Workload |
| --- | --- |
| Content hashing | Same as Individual |
| Leaf commitment generation | Same as Individual |
| Merkle tree construction | `buildDeliveryTree` / OpenZeppelin `StandardMerkleTree.of` over `N` leaves |
| Single-item proof generation | `tree.getProof(index)` only (tree already built outside this timed section) |
| Single-item proof verification | `verifyLeafProof(root, leaf, proof)` only — **does not** rebuild the tree |

**Optional shared baseline (not a required Individual Hash step):**

| Metric | Role |
| --- | --- |
| Merkle tree construction on Individual trials | Labeled `merkleTreeConstructionRole = optional-shared-baseline`. Kept so both variants can be compared on the same tree-build CPU cost if desired. It is **not** part of the Individual Hash on-chain submission path. |

Protocol:

1. Discard `warmupRuns`
2. Collect `measuredRuns` samples
3. Report median and p95 (and raw samples in the trial record)

### 5.3 Storage footprint labeling

`onChainEvidenceStorageBytes` is an **analytical** slot estimate (`storageFootprintMethod = analytical`), not a measured blockchain database size.

---

## 6. Experimental procedure (runner)

1. Record environment metadata (compiler, Foundry, Node, deps, OS/CPU, git commit, seed, config).
2. `forge build` under the default profile; start Anvil (`chainId = 31337`, `--hardfork cancun` to match `foundry.toml` `evm_version`).
3. Deploy `MockUSDC`, `IndividualHashEscrow`, `MerkleRootEscrow`; mint/approve mock tokens.
4. For each supported `N` and each variant:
   1. Generate deterministic artifacts from seed.
   2. Create → provider-approve → fund one escrow.
   3. Bind manifest/export to that contract address and escrow id (`deliveryVersion = 1`).
   4. Measure off-chain timings.
   5. Estimate submit gas; mine `submitDelivery`; record receipt gas and calldata sizes.
   6. Estimate verify gas for one leaf; `readContract` must return `Valid`.
5. Write machine-readable JSON under `benchmarks/results/raw/`, plus processed summary JSON and CSV tables under `benchmarks/results/processed/`.
6. For full mode, validate 14 paired trials (`7` sizes × `2` variants), Valid verifies, and finite metrics before accepting the run.

Smoke mode uses `N ∈ {1, 4}` only and is an infrastructure check, not a final result set. Full mode uses a distinct `experimentId` (`phase4-stage-4.2-full`) so smoke artifacts are not mixed into Stage 4.2 analysis.

---

## 7. Reproducibility record

Each raw result file includes:

- Solidity compiler version, optimizer, `optimizer_runs`, `via_ir`, EVM version
- Foundry / Anvil version strings
- Node.js and pnpm versions
- Dependency versions (Evidence Library, OZ merkle-tree, viem, OZ contracts pin)
- Chain id, random seed, experiment config path
- Git commit hash and dirty flag
- Hardware model, memory, OS for timing context
- Explicit measurement labels

---

## 8. Known limitations and error sources

1. **Anvil ≠ public mainnet fee market.** Gas units are comparable across variants; currency cost is out of scope unless a gas price is stated later.
2. **`eth_estimateGas` ≠ mined gas.** Estimates and receipts are stored in separate fields.
3. **Intrinsic gas is computed**, not returned by the client; derivation assumes EIP-2028 calldata pricing and no access-list.
4. **Submit gas includes shared workflow work** (`_openDelivery` / `_closeDelivery`, events), not only SSTORE of evidence.
5. **Cold vs warm storage / account access** can shift absolute gas; relative comparisons use the same deploy and fresh escrows per trial.
6. **Off-chain timings** are host wall-clock; background load and JIT warm-up affect absolute ms (hence warm-up + median/p95).
7. **`declaredItemCount` is not authenticated by the Merkle root** (protocol design); benchmarks treat it as metadata storage, not as a security metric.
8. Sizes above 100 cannot be measured against the deployed protocol without changing contracts (out of scope).

---

## 9. What Stage 4.1 does *not* claim

- No final scaling conclusions from smoke data
- No novelty claims beyond the implemented prototype comparison
- No fabricated citations or placeholder charts
