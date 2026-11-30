import {
  EVIDENCE_TYPE_LABELS,
  buildExport,
  buildManifest,
  hashFileBytes,
  type Hex,
} from "@evidencebound/evidence";
import { seededBytes, seededHex32 } from "./seed.js";

export interface ArtifactSpec {
  index: number;
  bytes: Uint8Array;
  contentHash: Hex;
  salt: Hex;
  storageKey: string;
}

export interface BindingParams {
  chainId: number;
  escrowContract: string;
  escrowId: number | bigint;
  deliveryVersion: number;
}

/**
 * Build N deterministic file artifacts from a fixed seed.
 * Content and salts are identical across variants for a given (seed, N, index);
 * only the on-chain binding (contract address / escrow id) changes later.
 */
export function generateArtifacts(
  seed: string,
  n: number,
  artifactByteLength: number,
): ArtifactSpec[] {
  const items: ArtifactSpec[] = [];
  for (let i = 0; i < n; i++) {
    const bytes = seededBytes(seed, `artifact:${n}:${i}`, artifactByteLength);
    items.push({
      index: i,
      bytes,
      contentHash: hashFileBytes(bytes),
      salt: seededHex32(seed, `salt:${n}:${i}`),
      storageKey: `bench-${n}-${i}`,
    });
  }
  return items;
}

/** Bind shared artifacts to a specific escrow contract/id and build a full export. */
export function buildBoundExport(artifacts: ArtifactSpec[], binding: BindingParams) {
  const manifest = buildManifest({
    chainId: binding.chainId,
    escrowContract: binding.escrowContract,
    escrowId: binding.escrowId,
    deliveryVersion: binding.deliveryVersion,
    items: artifacts.map((a) => ({
      index: a.index,
      evidenceType: EVIDENCE_TYPE_LABELS.file,
      contentHash: a.contentHash,
      salt: a.salt,
      byteLength: a.bytes.length,
      storageKey: a.storageKey,
    })),
  });
  return buildExport(manifest);
}
