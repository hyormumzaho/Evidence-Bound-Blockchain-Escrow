import {
  EVIDENCE_TYPE_LABELS,
  buildDeliveryTree,
  buildLeafFields,
  hashEvidenceLeaf,
  hashFileBytes,
  verifyLeafProof,
  type Hex,
} from "@evidencebound/evidence";
import type { EvidenceLeafFields } from "@evidencebound/shared";
import type { ArtifactSpec, BindingParams } from "./dataset.js";
import { measureRepeated } from "./stats.js";
import type { OffchainMetrics, TimingConfig, Variant } from "./types.js";

function boundLeafFields(
  artifacts: ArtifactSpec[],
  binding: BindingParams,
  contentHashes: Hex[],
): EvidenceLeafFields[] {
  return artifacts.map((a, i) =>
    buildLeafFields({
      chainId: binding.chainId,
      escrowContract: binding.escrowContract,
      escrowId: binding.escrowId,
      deliveryVersion: binding.deliveryVersion,
      itemIndex: a.index,
      evidenceTypeLabel: EVIDENCE_TYPE_LABELS.file,
      contentHash: contentHashes[i]!,
      salt: a.salt,
    }),
  );
}

/**
 * Stage 4.2 off-chain timings (separated operations).
 *
 * Individual Hash (required): content hashing, leaf commitment generation,
 *   single-item commitment verification (recompute leaf hash + equality).
 * Merkle Root (required): content hashing, leaf commitment generation,
 *   Merkle tree construction, single-item proof generation, single-item proof verification.
 *
 * merkleTreeConstruction for individual-hash is retained only as optionalSharedBaseline
 * (not a required Individual Hash workflow step).
 *
 * Proof verification does NOT rebuild the tree inside the timed section.
 */
export async function measureOffchain(input: {
  artifacts: ArtifactSpec[];
  binding: BindingParams;
  timing: TimingConfig;
  verifyItemIndex: number;
  variant: Variant;
}): Promise<OffchainMetrics> {
  const { artifacts, binding, timing, verifyItemIndex, variant } = input;
  const index = verifyItemIndex;
  if (index < 0 || index >= artifacts.length) {
    throw new Error(`verifyItemIndex ${index} out of range for N=${artifacts.length}`);
  }

  // Shared precompute outside timed sections where a later step needs fixed inputs.
  const baselineContentHashes = artifacts.map((a) => hashFileBytes(a.bytes));
  const baselineFields = boundLeafFields(artifacts, binding, baselineContentHashes);
  const baselineLeafHashes = baselineFields.map((f) => hashEvidenceLeaf(f));
  const baselineTree = buildDeliveryTree(baselineFields);
  const baselineProof = baselineTree.getProof(index);

  const contentHashing = await measureRepeated(timing, () => {
    for (const artifact of artifacts) {
      hashFileBytes(artifact.bytes);
    }
  });

  const leafCommitmentGeneration = await measureRepeated(timing, () => {
    const fields = boundLeafFields(artifacts, binding, baselineContentHashes);
    for (const leaf of fields) {
      hashEvidenceLeaf(leaf);
    }
  });

  const merkleTreeConstruction = await measureRepeated(timing, () => {
    buildDeliveryTree(baselineFields);
  });

  const proofGeneration =
    variant === "merkle-root"
      ? await measureRepeated(timing, () => {
          // Tree already exists; time only sibling-path extraction for one index.
          const proof = baselineTree.getProof(index);
          if (proof.length !== baselineProof.length) {
            throw new Error("Proof generation length mismatch");
          }
        })
      : null;

  const singleItemVerification = await measureRepeated(timing, () => {
    if (variant === "individual-hash") {
      const recomputed = hashEvidenceLeaf(baselineFields[index]!);
      if (recomputed !== baselineLeafHashes[index]) {
        throw new Error("Individual commitment verification failed");
      }
      return;
    }
    const fields = baselineFields[index]!;
    const ok = verifyLeafProof(baselineTree.root, fields, baselineProof);
    if (!ok) throw new Error("Merkle proof verification failed");
  });

  return {
    contentHashing,
    leafCommitmentGeneration,
    merkleTreeConstruction,
    merkleTreeConstructionRole:
      variant === "merkle-root" ? "required" : "optional-shared-baseline",
    proofGeneration,
    singleItemVerification,
  };
}
