import type { Hex } from "@evidencebound/shared";
import type { SizeMetrics, Variant } from "./types.js";

/** Analytical evidence-specific storage for the two variants. */
export function evidenceStorageBytes(variant: Variant, n: number): number {
  if (variant === "individual-hash") {
    // Solidity dynamic array: one length slot + one slot per bytes32 element.
    return 32 + n * 32;
  }
  // Separate mappings for root and declaredItemCount → two cold slots.
  return 32 + 32;
}

export function proofBytes(proof: Hex[]): { merkleProofBytes: number; merkleProofNodes: number } {
  return {
    merkleProofNodes: proof.length,
    merkleProofBytes: proof.length * 32,
  };
}

export function buildSizeMetrics(input: {
  variant: Variant;
  n: number;
  submitCalldataBytes: number;
  verifyCalldataBytes: number;
  proof: Hex[];
}): SizeMetrics {
  const proof = input.variant === "merkle-root" ? proofBytes(input.proof) : {
    merkleProofBytes: 0,
    merkleProofNodes: 0,
  };
  return {
    submitCalldataBytes: input.submitCalldataBytes,
    verifyCalldataBytes: input.verifyCalldataBytes,
    merkleProofBytes: proof.merkleProofBytes,
    merkleProofNodes: proof.merkleProofNodes,
    onChainEvidenceStorageBytes: evidenceStorageBytes(input.variant, input.n),
    storageFootprintMethod: "analytical",
    evidenceItemCount: input.n,
  };
}
