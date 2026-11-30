import {
  hashManifest,
  parseExport,
  parseExportJson,
  verifyExportLeaf,
  verifyLeafProof,
  hashEvidenceLeaf,
} from "@evidencebound/evidence";
import {
  EvidenceStatus,
  OffchainStatus,
  EVIDENCE_TYPE_LABELS,
  type EvidenceExport,
  type Hex,
} from "@evidencebound/shared";
import { createPublicClient, getAddress, http, type Address } from "viem";
import { escrowAbi, type EscrowVariant } from "@/lib/chain/abis";
import { getDeploymentAddresses } from "@/lib/chain/addresses";
import { anvil, ANVIL_CHAIN_ID, getRpcUrl } from "@/lib/chain/config";

export type ItemVerdict = {
  index: number;
  evidenceType: string;
  contentHash: Hex;
  leafHash: Hex;
  offchain: {
    ok: boolean;
    status: string | number;
    message?: string;
    contentChecked: boolean;
    contentNote: string;
  };
  onchain: {
    ok: boolean | null;
    status: number | null;
    message?: string;
    storedCommitment?: Hex | null;
  };
};

export type BundleVerdict = {
  overall: "valid" | "invalid" | "incomplete";
  summary: string;
  warnings: string[];
  exportMeta: {
    chainId: string;
    escrowContract: string;
    escrowId: string;
    deliveryVersion: string;
    manifestHash: Hex;
    root: Hex;
    declaredItemCount: number;
    leafCount: number;
  };
  variant: EscrowVariant | "unknown";
  rpcUrl: string;
  rpcOk: boolean;
  onChainRootOrBundle?: Hex | null;
  items: ItemVerdict[];
};

export type ArtifactMap = Record<number, { bytes?: Uint8Array; url?: string }>;

function detectVariant(escrowContract: string): EscrowVariant | "unknown" {
  try {
    const addr = getAddress(escrowContract);
    const deployment = getDeploymentAddresses();
    if (deployment.individualHashEscrow && getAddress(deployment.individualHashEscrow) === addr) {
      return "individual";
    }
    if (deployment.merkleRootEscrow && getAddress(deployment.merkleRootEscrow) === addr) {
      return "merkle";
    }
  } catch {
    // ignore
  }
  return "unknown";
}

function contentNoteForType(evidenceType: string, hasArtifact: boolean): string {
  if (evidenceType === EVIDENCE_TYPE_LABELS.urlReference) {
    return hasArtifact
      ? "URL-string commitment checked (not remote page content)."
      : "URL artifact not provided — only manifest contentHash checked.";
  }
  return hasArtifact
    ? "File bytes rehashed and matched contentHash."
    : "File bytes not provided — content not verified, only commitment integrity.";
}

function leafStruct(fields: EvidenceExport["leaves"][number]["fields"]) {
  return {
    schemaVersion: fields.schemaVersion,
    chainId: fields.chainId,
    escrowContract: fields.escrowContract as Address,
    escrowId: fields.escrowId,
    deliveryVersion: fields.deliveryVersion,
    itemIndex: fields.itemIndex,
    evidenceType: fields.evidenceType,
    contentHash: fields.contentHash,
    salt: fields.salt,
  };
}

/**
 * Independent verifier — uses Evidence Library + optional RPC.
 * Does not read SQLite or private upload storage.
 */
export async function verifyEvidenceBundle(input: {
  json: string | unknown;
  artifacts?: ArtifactMap;
  rpcUrl?: string;
  /** Force variant when contract address is unknown to local deployments. */
  variantHint?: EscrowVariant;
}): Promise<BundleVerdict> {
  const warnings: string[] = [];
  const rpcUrl = input.rpcUrl?.trim() || getRpcUrl();

  let evidenceExport: EvidenceExport;
  try {
    evidenceExport =
      typeof input.json === "string" ? parseExportJson(input.json) : parseExport(input.json);
  } catch (err) {
    return {
      overall: "invalid",
      summary: err instanceof Error ? err.message : "Invalid JSON / export schema",
      warnings: [],
      exportMeta: {
        chainId: "",
        escrowContract: "",
        escrowId: "",
        deliveryVersion: "",
        manifestHash: "0x" as Hex,
        root: "0x" as Hex,
        declaredItemCount: 0,
        leafCount: 0,
      },
      variant: "unknown",
      rpcUrl,
      rpcOk: false,
      items: [],
    };
  }

  const recomputedManifest = hashManifest(evidenceExport.manifest);
  if (recomputedManifest.toLowerCase() !== evidenceExport.manifestHash.toLowerCase()) {
    return {
      overall: "invalid",
      summary: "manifestHash does not match recomputed hashManifest(manifest)",
      warnings: ["Manifest integrity failed"],
      exportMeta: {
        chainId: evidenceExport.manifest.chainId,
        escrowContract: evidenceExport.manifest.escrowContract,
        escrowId: evidenceExport.manifest.escrowId,
        deliveryVersion: evidenceExport.manifest.deliveryVersion,
        manifestHash: evidenceExport.manifestHash,
        root: evidenceExport.root,
        declaredItemCount: evidenceExport.declaredItemCount,
        leafCount: evidenceExport.leaves.length,
      },
      variant: detectVariant(evidenceExport.manifest.escrowContract),
      rpcUrl,
      rpcOk: false,
      items: [],
    };
  }

  if (evidenceExport.declaredItemCount !== evidenceExport.leaves.length) {
    warnings.push(
      "declaredItemCount differs from leaves.length — declared count is not authenticated by the Merkle root.",
    );
  } else {
    warnings.push(
      "declaredItemCount is provider-declared metadata and is not cryptographically proven by the Merkle root.",
    );
  }

  warnings.push(
    "Successful membership / commitment match proves integrity binding, not work quality or authenticity of real-world delivery.",
  );

  const variant = input.variantHint ?? detectVariant(evidenceExport.manifest.escrowContract);
  const binding = {
    chainId: evidenceExport.manifest.chainId,
    escrowContract: evidenceExport.manifest.escrowContract,
    escrowId: evidenceExport.manifest.escrowId,
    deliveryVersion: Number(evidenceExport.manifest.deliveryVersion),
  };

  const items: ItemVerdict[] = [];
  let offchainAllOk = true;
  let anyContentUnchecked = false;

  for (let i = 0; i < evidenceExport.leaves.length; i++) {
    const leaf = evidenceExport.leaves[i];
    const manifestItem = evidenceExport.manifest.items[i];
    const artifact = input.artifacts?.[i];
    const hasArtifact = Boolean(artifact?.bytes || artifact?.url);

    // Always verify proof against export.root for integrity of the bundle itself.
    const proofOk = verifyLeafProof(evidenceExport.root, leaf.fields, leaf.proof);
    const leafHashOk = hashEvidenceLeaf(leaf.fields) === leaf.leafHash;

    const off = verifyExportLeaf({
      evidenceExport,
      index: i,
      artifact: hasArtifact ? artifact : undefined,
      binding,
      checkProof: true,
    });

    if (!off.ok) offchainAllOk = false;
    if (!hasArtifact) anyContentUnchecked = true;

    items.push({
      index: i,
      evidenceType: manifestItem.evidenceType,
      contentHash: leaf.fields.contentHash,
      leafHash: leaf.leafHash,
      offchain: {
        ok: off.ok && proofOk && leafHashOk,
        status: off.status,
        message: off.ok
          ? proofOk && leafHashOk
            ? undefined
            : !proofOk
              ? "Merkle proof failed against export root"
              : "leafHash mismatch"
          : "message" in off
            ? off.message
            : "Off-chain check failed",
        contentChecked: hasArtifact,
        contentNote: contentNoteForType(manifestItem.evidenceType, hasArtifact),
      },
      onchain: { ok: null, status: null, message: "RPC not queried yet" },
    });
  }

  // On-chain section — RPC probe is separate from contract call failures
  let rpcOk = false;
  let onChainRootOrBundle: Hex | null = null;
  let onchainQueried = false;
  let onchainAllOk = true;

  const client = createPublicClient({
    chain: { ...anvil, id: Number(evidenceExport.manifest.chainId) || ANVIL_CHAIN_ID },
    transport: http(rpcUrl, { timeout: 4_000 }),
  });

  try {
    const chainId = await client.getChainId();
    rpcOk = true;
    onchainQueried = true;
    if (BigInt(chainId) !== BigInt(evidenceExport.manifest.chainId)) {
      warnings.push(
        `RPC chainId ${chainId} ≠ bundle chainId ${evidenceExport.manifest.chainId}`,
      );
      onchainAllOk = false;
    }
  } catch (err) {
    rpcOk = false;
    onchainAllOk = false;
    warnings.push(
      `RPC unavailable (${rpcUrl}): ${err instanceof Error ? err.message : String(err)}`,
    );
    for (const item of items) {
      item.onchain = {
        ok: null,
        status: null,
        message: "RPC unreachable — on-chain membership not checked",
      };
    }
  }

  if (rpcOk) {
    const escrowAddress = getAddress(evidenceExport.manifest.escrowContract);
    const escrowId = BigInt(evidenceExport.manifest.escrowId);
    const deliveryVersion = Number(evidenceExport.manifest.deliveryVersion);

    if (variant === "unknown") {
      warnings.push(
        "Escrow contract not in local deployments — on-chain membership checks skipped. Pass variantHint or configure addresses.",
      );
      for (const item of items) {
        item.onchain = {
          ok: null,
          status: null,
          message: "Unknown variant / contract not in local deployment map",
        };
      }
      onchainAllOk = false;
    } else {
      const abi = escrowAbi(variant);
      try {
        const view = (await client.readContract({
          address: escrowAddress,
          abi,
          functionName: "getEscrow",
          args: [escrowId],
        })) as { deliveryVersion: number };

        if (Number(view.deliveryVersion) < deliveryVersion) {
          warnings.push(
            `On-chain deliveryVersion ${view.deliveryVersion} < bundle ${deliveryVersion} (UnknownDelivery risk)`,
          );
        }

        if (variant === "merkle") {
          const root = (await client.readContract({
            address: escrowAddress,
            abi,
            functionName: "deliveryRoot",
            args: [escrowId, deliveryVersion],
          })) as Hex;
          onChainRootOrBundle = root;
          if (!root || root === ("0x" + "00".repeat(32))) {
            onchainAllOk = false;
            warnings.push("On-chain deliveryRoot is zero / unknown delivery");
          } else if (root.toLowerCase() !== evidenceExport.root.toLowerCase()) {
            onchainAllOk = false;
            warnings.push("Export Merkle root ≠ on-chain deliveryRoot");
          }

          const declared = (await client.readContract({
            address: escrowAddress,
            abi,
            functionName: "declaredItemCount",
            args: [escrowId, deliveryVersion],
          })) as number;
          if (Number(declared) !== evidenceExport.declaredItemCount) {
            warnings.push(
              `On-chain declaredItemCount ${declared} ≠ export ${evidenceExport.declaredItemCount} (metadata only)`,
            );
          }

          for (const item of items) {
            const fields = evidenceExport.leaves[item.index].fields;
            const proof = evidenceExport.leaves[item.index].proof;
            try {
              const status = (await client.readContract({
                address: escrowAddress,
                abi,
                functionName: "verifyEvidence",
                args: [escrowId, leafStruct(fields), proof],
              })) as number;
              const ok = status === EvidenceStatus.Valid;
              if (!ok) onchainAllOk = false;
              item.onchain = {
                ok,
                status,
                message: ok
                  ? "On-chain verifyEvidence Valid (membership vs stored root)"
                  : `On-chain status ${status}`,
                storedCommitment: root,
              };
            } catch (err) {
              onchainAllOk = false;
              item.onchain = {
                ok: false,
                status: null,
                message: err instanceof Error ? err.message : "verifyEvidence failed",
              };
            }
          }
        } else {
          const count = (await client.readContract({
            address: escrowAddress,
            abi,
            functionName: "commitmentCount",
            args: [escrowId, deliveryVersion],
          })) as bigint;
          if (Number(count) !== evidenceExport.leaves.length) {
            warnings.push(
              `On-chain commitmentCount ${count} ≠ export leaves ${evidenceExport.leaves.length}`,
            );
            onchainAllOk = false;
          }

          for (const item of items) {
            const fields = evidenceExport.leaves[item.index].fields;
            try {
              const stored = (await client.readContract({
                address: escrowAddress,
                abi,
                functionName: "commitmentAt",
                args: [escrowId, deliveryVersion, BigInt(item.index)],
              })) as Hex;
              const status = (await client.readContract({
                address: escrowAddress,
                abi,
                functionName: "verifyEvidence",
                args: [escrowId, leafStruct(fields)],
              })) as number;
              const match = stored.toLowerCase() === item.leafHash.toLowerCase();
              const ok = status === EvidenceStatus.Valid && match;
              if (!ok) onchainAllOk = false;
              item.onchain = {
                ok,
                status,
                message: ok
                  ? "On-chain verifyEvidence Valid + commitmentAt match"
                  : !match
                    ? "commitmentAt ≠ leafHash"
                    : `On-chain status ${status}`,
                storedCommitment: stored,
              };
            } catch (err) {
              onchainAllOk = false;
              item.onchain = {
                ok: false,
                status: null,
                message: err instanceof Error ? err.message : "commitment read failed",
              };
            }
          }
        }
      } catch (err) {
        onchainAllOk = false;
        warnings.push(
          `On-chain read failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        for (const item of items) {
          item.onchain = {
            ok: false,
            status: null,
            message: err instanceof Error ? err.message : "On-chain escrow read failed",
          };
        }
      }
    }
  }

  let overall: BundleVerdict["overall"];
  let summary: string;
  if (!offchainAllOk) {
    overall = "invalid";
    summary = "Off-chain integrity failed (manifest / leaf / proof / binding / content).";
  } else if (!onchainQueried || !rpcOk || variant === "unknown") {
    overall = "incomplete";
    summary = anyContentUnchecked
      ? "Off-chain structure OK; content and/or on-chain membership incomplete."
      : "Off-chain structure OK; on-chain membership incomplete (RPC / variant).";
  } else if (!onchainAllOk) {
    overall = "invalid";
    summary = "Off-chain OK but on-chain commitment / verifyEvidence failed.";
  } else if (anyContentUnchecked) {
    overall = "incomplete";
    summary =
      "Commitments match on-chain, but one or more item contents were not provided for rehash.";
  } else {
    overall = "valid";
    summary =
      "Bundle integrity OK and on-chain membership Valid. This does not certify work quality.";
  }

  return {
    overall,
    summary,
    warnings,
    exportMeta: {
      chainId: evidenceExport.manifest.chainId,
      escrowContract: evidenceExport.manifest.escrowContract,
      escrowId: evidenceExport.manifest.escrowId,
      deliveryVersion: evidenceExport.manifest.deliveryVersion,
      manifestHash: evidenceExport.manifestHash,
      root: evidenceExport.root,
      declaredItemCount: evidenceExport.declaredItemCount,
      leafCount: evidenceExport.leaves.length,
    },
    variant,
    rpcUrl,
    rpcOk,
    onChainRootOrBundle,
    items,
  };
}

export { OffchainStatus, EvidenceStatus };
