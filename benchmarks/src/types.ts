import type { Hex } from "@evidencebound/shared";

export type { Hex };

export type Variant = "individual-hash" | "merkle-root";

export interface EscrowConfig {
  amount: string;
  reviewPeriodSeconds: number;
  revisionDeliveryWindowSeconds: number;
  deliveryHorizonSeconds: number;
  templateHash: Hex;
  agreementNoncePrefix: string;
}

export interface TimingConfig {
  warmupRuns: number;
  measuredRuns: number;
}

export interface ExperimentConfig {
  experimentId: string;
  mode: "smoke" | "full";
  randomSeed: string;
  /** Requested sizes; runner filters to contract-supported values. */
  proposedSizes: number[];
  artifactByteLength: number;
  chainId: number;
  anvilPort: number;
  escrow: EscrowConfig;
  timing: TimingConfig;
  verifyItemIndex: number;
  variants: Variant[];
}

export interface TimingStats {
  samplesMs: number[];
  medianMs: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
  warmupRuns: number;
  measuredRuns: number;
}

export interface SizeMetrics {
  /** ABI-encoded submitDelivery calldata length in bytes (includes 4-byte selector). */
  submitCalldataBytes: number;
  /** ABI-encoded verifyEvidence calldata length in bytes (includes 4-byte selector). */
  verifyCalldataBytes: number;
  /** Merkle proof length in bytes (32 * proof nodes). Zero for individual-hash. */
  merkleProofBytes: number;
  /** Merkle proof node count. Zero for individual-hash. */
  merkleProofNodes: number;
  /**
   * Analytical evidence-specific storage footprint in bytes (not a measured DB size).
   * Individual: 32 (array length) + N*32 (commitments).
   * Merkle: 32 (root) + 32 (declaredItemCount mapping slot).
   */
  onChainEvidenceStorageBytes: number;
  /** Always "analytical" for Stage 4.2 — formula-based slot estimate. */
  storageFootprintMethod: "analytical";
  evidenceItemCount: number;
}

export interface GasMetrics {
  /**
   * Gas paid by the mined submitDelivery transaction (`receipt.gasUsed`).
   * Includes intrinsic gas + execution. Not comparable to eth_estimateGas.
   */
  submitTransactionGasUsed: number;
  /**
   * Intrinsic gas of the mined submitDelivery tx (21_000 + calldata stipend).
   * Computed from calldata bytes; not measured by the EVM meter.
   */
  submitIntrinsicGas: number;
  /**
   * Derived execution gas: submitTransactionGasUsed - submitIntrinsicGas.
   * Still distinct from eth_estimateGas.
   */
  submitExecutionGas: number;
  /**
   * eth_estimateGas for submitDelivery before mining. Labeled estimate only.
   */
  submitGasEstimate: number;
  /**
   * eth_estimateGas for verifyEvidence (view). Labeled estimate only.
   * Not transaction gas — verifyEvidence is not state-changing in this protocol.
   */
  verifyGasEstimate: number;
  submitTxHash: Hex;
}

export interface OffchainMetrics {
  /** hashFileBytes over all N artifacts. */
  contentHashing: TimingStats;
  /** buildLeafFields + hashEvidenceLeaf for all N items (content hashes fixed). */
  leafCommitmentGeneration: TimingStats;
  /**
   * buildDeliveryTree over N leaves.
   * Role: required for merkle-root; optional-shared-baseline for individual-hash.
   */
  merkleTreeConstruction: TimingStats;
  merkleTreeConstructionRole: "required" | "optional-shared-baseline";
  /** tree.getProof(index) only; null for individual-hash. */
  proofGeneration: TimingStats | null;
  /**
   * Individual: recompute leaf hash and compare to expected commitment.
   * Merkle: verifyLeafProof(root, leaf, proof) without rebuilding the tree.
   */
  singleItemVerification: TimingStats;
}

export interface TrialRecord {
  experimentId: string;
  mode: string;
  variant: Variant;
  n: number;
  escrowId: string;
  escrowContract: Hex;
  deliveryVersion: number;
  sizes: SizeMetrics;
  gas: GasMetrics;
  offchain: OffchainMetrics;
  verifyItemIndex: number;
  verifyStatus: number;
}

export interface ConstraintNote {
  maxEvidenceItems: number;
  proposedSizes: number[];
  supportedSizes: number[];
  excludedSizes: number[];
  exclusionReason: string;
}

export interface EnvironmentMetadata {
  capturedAt: string;
  gitCommitHash: string;
  gitDirty: boolean;
  nodeVersion: string;
  pnpmVersion: string | null;
  forgeVersion: string | null;
  anvilVersion: string | null;
  solidityCompiler: string;
  optimizer: boolean;
  optimizerRuns: number;
  viaIr: boolean;
  evmVersion: string;
  chainId: number;
  randomSeed: string;
  os: {
    platform: string;
    release: string;
    arch: string;
    type: string;
  };
  hardware: {
    cpuModel: string | null;
    memoryBytes: number | null;
  };
  dependencyVersions: Record<string, string>;
  foundryProfile: string;
}

export interface ExperimentMetadata extends EnvironmentMetadata {
  experimentId: string;
  mode: string;
  configPath: string;
  supportedSizes: number[];
  constraints: ConstraintNote;
  measurementLabels: {
    submitTransactionGasUsed: string;
    submitGasEstimate: string;
    verifyGasEstimate: string;
    offchainTimings: string;
  };
}

export interface ExperimentResultFile {
  schema: "evidencebound.benchmark-result.v1";
  metadata: ExperimentMetadata;
  trials: TrialRecord[];
}
