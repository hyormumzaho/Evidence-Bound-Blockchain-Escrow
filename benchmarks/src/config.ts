import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MAX_EVIDENCE_ITEMS, type Hex } from "@evidencebound/shared";
import type { ConstraintNote, ExperimentConfig, Variant } from "./types.js";

function isHex(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value);
}

function assertConfig(raw: unknown): ExperimentConfig {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Config must be a JSON object");
  }
  const cfg = raw as Record<string, unknown>;
  if (typeof cfg.experimentId !== "string") throw new Error("experimentId required");
  if (cfg.mode !== "smoke" && cfg.mode !== "full") throw new Error("mode must be smoke|full");
  if (typeof cfg.randomSeed !== "string" || cfg.randomSeed.length === 0) {
    throw new Error("randomSeed required");
  }
  if (!Array.isArray(cfg.proposedSizes) || cfg.proposedSizes.some((n) => typeof n !== "number")) {
    throw new Error("proposedSizes must be number[]");
  }
  if (typeof cfg.artifactByteLength !== "number" || cfg.artifactByteLength < 1) {
    throw new Error("artifactByteLength must be >= 1");
  }
  if (typeof cfg.chainId !== "number") throw new Error("chainId required");
  if (typeof cfg.anvilPort !== "number") throw new Error("anvilPort required");
  if (typeof cfg.verifyItemIndex !== "number") throw new Error("verifyItemIndex required");
  if (!Array.isArray(cfg.variants)) throw new Error("variants required");

  const escrowRaw = cfg.escrow as Record<string, unknown>;
  const timingRaw = cfg.timing as Record<string, unknown>;
  if (!escrowRaw || !timingRaw) throw new Error("escrow and timing required");
  if (!isHex(escrowRaw.templateHash) || escrowRaw.templateHash.length !== 66) {
    throw new Error("escrow.templateHash must be bytes32 hex");
  }

  const variants = cfg.variants as Variant[];
  for (const v of variants) {
    if (v !== "individual-hash" && v !== "merkle-root") {
      throw new Error(`Unknown variant: ${v}`);
    }
  }

  return {
    experimentId: cfg.experimentId,
    mode: cfg.mode,
    randomSeed: cfg.randomSeed,
    proposedSizes: cfg.proposedSizes as number[],
    artifactByteLength: cfg.artifactByteLength,
    chainId: cfg.chainId,
    anvilPort: cfg.anvilPort,
    verifyItemIndex: cfg.verifyItemIndex,
    variants,
    escrow: {
      amount: String(escrowRaw.amount),
      reviewPeriodSeconds: Number(escrowRaw.reviewPeriodSeconds),
      revisionDeliveryWindowSeconds: Number(escrowRaw.revisionDeliveryWindowSeconds),
      deliveryHorizonSeconds: Number(escrowRaw.deliveryHorizonSeconds),
      templateHash: escrowRaw.templateHash,
      agreementNoncePrefix: String(escrowRaw.agreementNoncePrefix),
    },
    timing: {
      warmupRuns: Number(timingRaw.warmupRuns),
      measuredRuns: Number(timingRaw.measuredRuns),
    },
  };
}

export function loadConfig(configPath: string): ExperimentConfig {
  const absolute = resolve(configPath);
  const raw = JSON.parse(readFileSync(absolute, "utf8")) as unknown;
  return assertConfig(raw);
}

/** Sizes both contracts accept: 1..MAX_EVIDENCE_ITEMS inclusive. */
export function resolveSupportedSizes(proposed: number[]): ConstraintNote {
  const supportedSizes = proposed.filter(
    (n) => Number.isInteger(n) && n >= 1 && n <= MAX_EVIDENCE_ITEMS,
  );
  const excludedSizes = proposed.filter((n) => !supportedSizes.includes(n));
  return {
    maxEvidenceItems: MAX_EVIDENCE_ITEMS,
    proposedSizes: [...proposed],
    supportedSizes,
    excludedSizes,
    exclusionReason:
      excludedSizes.length === 0
        ? "All proposed sizes are within MAX_EVIDENCE_ITEMS."
        : `EscrowBase.MAX_EVIDENCE_ITEMS = ${MAX_EVIDENCE_ITEMS}; sizes above this are rejected by both IndividualHashEscrow and MerkleRootEscrow submitDelivery.`,
  };
}
