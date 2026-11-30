import { describe, expect, it } from "vitest";
import {
  createWalletClient,
  http,
  publicActions,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hashFileBytes, serializeExport } from "@evidencebound/evidence";
import { ANVIL_KEY_0, ANVIL_KEY_1 } from "./helpers";
import { buildCreateAgreement } from "@/lib/escrow/agreement";
import { parseMockUsdcToBaseUnits } from "@/lib/escrow/amount";
import { parseEscrowCreatedFromReceipt } from "@/lib/escrow/events";
import {
  buildDeliveryExport,
  draftFromUploadedFile,
  submitPayloadForVariant,
} from "@/lib/evidence/build";
import {
  individualHashEscrowAbi,
  merkleRootEscrowAbi,
  mockUsdcAbi,
  type EscrowVariant,
} from "@/lib/chain/abis";
import { verifyEvidenceBundle } from "@/lib/verifier/run";

const ANVIL_KEY_2 = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as const;

const FIXED_SALT = ("0x" + "ab".repeat(32)) as Hex;
const FILE_BYTES = new TextEncoder().encode("Stage 3.9 verifier fixture");

function loadDeployment(): {
  mockUSDC: Address;
  individualHashEscrow: Address;
  merkleRootEscrow: Address;
} | null {
  const candidates = [
    join(process.cwd(), "../../packages/contracts/deployments/31337.json"),
    join(process.cwd(), "../contracts/deployments/31337.json"),
    join(process.cwd(), "packages/contracts/deployments/31337.json"),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const doc = JSON.parse(readFileSync(path, "utf8"));
    if (doc.mockUSDC && doc.individualHashEscrow && doc.merkleRootEscrow) {
      return {
        mockUSDC: doc.mockUSDC,
        individualHashEscrow: doc.individualHashEscrow,
        merkleRootEscrow: doc.merkleRootEscrow,
      };
    }
  }
  return null;
}

function makeBundle(escrowContract: Address, escrowId = 42, deliveryVersion = 1) {
  const draft = draftFromUploadedFile({
    storageKey: "c".repeat(32),
    contentHash: hashFileBytes(FILE_BYTES) as Hex,
    byteLength: FILE_BYTES.length,
    originalFilename: "v.txt",
  });
  draft.salt = FIXED_SALT;
  const evidenceExport = buildDeliveryExport({
    chainId: 31337,
    escrowContract,
    escrowId,
    deliveryVersion,
    items: [draft],
  });
  return { evidenceExport, draft };
}

describe("Stage 3.9 independent verifier (no SQLite)", () => {
  const fakeContract = "0x1111111111111111111111111111111111111111" as Address;

  it("rejects invalid JSON", async () => {
    const verdict = await verifyEvidenceBundle({
      json: "{not-json",
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "individual",
    });
    expect(verdict.overall).toBe("invalid");
    expect(verdict.items).toHaveLength(0);
  });

  it("marks missing file bytes as incomplete (content not verified)", async () => {
    const { evidenceExport } = makeBundle(fakeContract);
    const verdict = await verifyEvidenceBundle({
      json: evidenceExport,
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "individual",
    });
    expect(verdict.items[0]?.offchain.ok).toBe(true);
    expect(verdict.items[0]?.offchain.contentChecked).toBe(false);
    expect(verdict.items[0]?.offchain.contentNote).toMatch(/not verified/i);
    expect(verdict.overall).toBe("incomplete");
    expect(verdict.rpcOk).toBe(false);
  });

  it("detects changed contentHash via wrong file bytes", async () => {
    const { evidenceExport } = makeBundle(fakeContract);
    const verdict = await verifyEvidenceBundle({
      json: evidenceExport,
      artifacts: { 0: { bytes: new TextEncoder().encode("tampered-bytes") } },
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "individual",
    });
    expect(verdict.overall).toBe("invalid");
    expect(verdict.items[0]?.offchain.ok).toBe(false);
    expect(String(verdict.items[0]?.offchain.message ?? "")).toMatch(/content hash|mismatch/i);
  });

  it("detects changed salt (export integrity / parseExport)", async () => {
    const { evidenceExport } = makeBundle(fakeContract);
    const raw = JSON.parse(serializeExport(evidenceExport)) as Record<string, unknown>;
    const leaves = raw.leaves as Array<{ fields: { salt: string }; leafHash: string }>;
    leaves[0]!.fields.salt = "0x" + "cd".repeat(32);
    // leave leafHash stale so library rejects integrity

    const verdict = await verifyEvidenceBundle({
      json: raw,
      artifacts: { 0: { bytes: FILE_BYTES } },
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "individual",
    });
    expect(verdict.overall).toBe("invalid");
    expect(verdict.summary).toMatch(/leafHash|salt|manifest|match/i);
  });

  it("detects wrong escrowId (export leaf ≠ manifest)", async () => {
    const { evidenceExport } = makeBundle(fakeContract, 42);
    const raw = JSON.parse(serializeExport(evidenceExport)) as Record<string, unknown>;
    const leaves = raw.leaves as Array<{ fields: { escrowId: string }; leafHash: string }>;
    leaves[0]!.fields.escrowId = "99";
    // recompute would be needed for a consistent leaf — stale leafHash fails parseExport

    const verdict = await verifyEvidenceBundle({
      json: raw,
      artifacts: { 0: { bytes: FILE_BYTES } },
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "individual",
    });
    expect(verdict.overall).toBe("invalid");
    expect(verdict.summary).toMatch(/leafHash|escrow|manifest|match/i);
  });

  it("detects wrong deliveryVersion (export integrity)", async () => {
    const { evidenceExport } = makeBundle(fakeContract, 42, 1);
    const raw = JSON.parse(serializeExport(evidenceExport)) as Record<string, unknown>;
    const leaves = raw.leaves as Array<{ fields: { deliveryVersion: number } }>;
    leaves[0]!.fields.deliveryVersion = 9;

    const verdict = await verifyEvidenceBundle({
      json: raw,
      artifacts: { 0: { bytes: FILE_BYTES } },
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "merkle",
    });
    expect(verdict.overall).toBe("invalid");
    expect(verdict.summary).toMatch(/leafHash|delivery|manifest|match/i);
  });

  it("detects wrong Merkle proof", async () => {
    const a = draftFromUploadedFile({
      storageKey: "a".repeat(32),
      contentHash: hashFileBytes(FILE_BYTES) as Hex,
      byteLength: FILE_BYTES.length,
    });
    a.salt = FIXED_SALT;
    const bBytes = new TextEncoder().encode("second");
    const b = draftFromUploadedFile({
      storageKey: "b".repeat(32),
      contentHash: hashFileBytes(bBytes) as Hex,
      byteLength: bBytes.length,
    });
    b.salt = ("0x" + "ef".repeat(32)) as Hex;
    const evidenceExport = buildDeliveryExport({
      chainId: 31337,
      escrowContract: fakeContract,
      escrowId: 1,
      deliveryVersion: 1,
      items: [a, b],
    });
    expect(evidenceExport.leaves[0]!.proof.length).toBeGreaterThan(0);

    const raw = JSON.parse(serializeExport(evidenceExport)) as Record<string, unknown>;
    const leaves = raw.leaves as Array<{ proof: string[] }>;
    const bad = leaves[0]!.proof[0]!;
    leaves[0]!.proof[0] = `0x${"00".repeat(31)}${bad.slice(-2) === "00" ? "01" : "00"}`;

    const verdict = await verifyEvidenceBundle({
      json: raw,
      artifacts: { 0: { bytes: FILE_BYTES }, 1: { bytes: bBytes } },
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "merkle",
    });
    expect(verdict.overall).toBe("invalid");
    expect(verdict.summary).toMatch(/proof/i);
  });

  it("reports unavailable RPC without using SQLite", async () => {
    const { evidenceExport } = makeBundle(fakeContract);
    const verdict = await verifyEvidenceBundle({
      json: serializeExport(evidenceExport),
      artifacts: { 0: { bytes: FILE_BYTES } },
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "individual",
    });
    expect(verdict.rpcOk).toBe(false);
    expect(verdict.overall).toBe("incomplete");
    expect(verdict.warnings.some((w) => /RPC unavailable/i.test(w))).toBe(true);
    expect(verdict.items[0]?.onchain.ok).toBeNull();
  });

  it("warns that declaredItemCount is not proven by root", async () => {
    const { evidenceExport } = makeBundle(fakeContract);
    const verdict = await verifyEvidenceBundle({
      json: evidenceExport,
      rpcUrl: "http://127.0.0.1:1",
      variantHint: "merkle",
    });
    expect(verdict.warnings.some((w) => /declaredItemCount/i.test(w))).toBe(true);
  });
});

describe("Stage 3.9 Anvil verifier e2e (optional)", () => {
  async function fundAndSubmit(opts: {
    variant: EscrowVariant;
    escrowAddress: Address;
    mockUSDC: Address;
    rpc: string;
  }) {
    const payer = privateKeyToAccount(ANVIL_KEY_0);
    const provider = privateKeyToAccount(ANVIL_KEY_1);
    const arbitrator = privateKeyToAccount(ANVIL_KEY_2);
    const abi = opts.variant === "individual" ? individualHashEscrowAbi : merkleRootEscrowAbi;

    const payerClient = createWalletClient({
      account: payer,
      chain: { ...foundry, id: 31337 },
      transport: http(opts.rpc, { timeout: 3_000 }),
    }).extend(publicActions);
    const providerClient = createWalletClient({
      account: provider,
      chain: { ...foundry, id: 31337 },
      transport: http(opts.rpc),
    }).extend(publicActions);

    const deadline = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
    const amount = parseMockUsdcToBaseUnits("2");
    const built = buildCreateAgreement({
      agreementNonce: `v39-${opts.variant}-${Date.now()}-${Math.random()}`,
      amountBaseUnits: amount,
      arbitrator: arbitrator.address,
      chainId: 31337,
      deliveryDeadline: deadline,
      escrowContract: opts.escrowAddress,
      payer: payer.address,
      provider: provider.address,
      reviewPeriod: 3600,
      revisionDeliveryWindow: 7200,
      token: opts.mockUSDC,
    });

    const createHash = await payerClient.writeContract({
      address: opts.escrowAddress,
      abi,
      functionName: "createEscrow",
      args: [
        provider.address,
        arbitrator.address,
        amount,
        BigInt(deadline),
        3600n,
        7200n,
        built.agreementHash,
        built.templateHash,
      ],
      chain: { ...foundry, id: 31337 },
      account: payer,
    });
    const createReceipt = await payerClient.waitForTransactionReceipt({ hash: createHash });
    const created = parseEscrowCreatedFromReceipt(createReceipt, opts.variant);

    await providerClient.waitForTransactionReceipt({
      hash: await providerClient.writeContract({
        address: opts.escrowAddress,
        abi,
        functionName: "approveAgreement",
        args: [created.escrowId, built.agreementHash],
        chain: { ...foundry, id: 31337 },
        account: provider,
      }),
    });

    await payerClient.waitForTransactionReceipt({
      hash: await payerClient.writeContract({
        address: opts.mockUSDC,
        abi: mockUsdcAbi,
        functionName: "mint",
        args: [payer.address, amount],
        chain: { ...foundry, id: 31337 },
        account: payer,
      }),
    });
    await payerClient.waitForTransactionReceipt({
      hash: await payerClient.writeContract({
        address: opts.mockUSDC,
        abi: mockUsdcAbi,
        functionName: "approve",
        args: [opts.escrowAddress, amount],
        chain: { ...foundry, id: 31337 },
        account: payer,
      }),
    });
    await payerClient.waitForTransactionReceipt({
      hash: await payerClient.writeContract({
        address: opts.escrowAddress,
        abi,
        functionName: "fund",
        args: [created.escrowId],
        chain: { ...foundry, id: 31337 },
        account: payer,
      }),
    });

    const draft = draftFromUploadedFile({
      storageKey: "d".repeat(32),
      contentHash: hashFileBytes(FILE_BYTES) as Hex,
      byteLength: FILE_BYTES.length,
      originalFilename: "v.txt",
    });
    draft.salt = FIXED_SALT;
    const evidenceExport = buildDeliveryExport({
      chainId: 31337,
      escrowContract: opts.escrowAddress,
      escrowId: Number(created.escrowId),
      deliveryVersion: 1,
      items: [draft],
    });
    const payload = submitPayloadForVariant(evidenceExport, opts.variant);

    if (opts.variant === "individual") {
      await providerClient.waitForTransactionReceipt({
        hash: await providerClient.writeContract({
          address: opts.escrowAddress,
          abi,
          functionName: "submitDelivery",
          args: [created.escrowId, (payload as { commitments: Hex[] }).commitments],
          chain: { ...foundry, id: 31337 },
          account: provider,
        }),
      });
    } else {
      await providerClient.waitForTransactionReceipt({
        hash: await providerClient.writeContract({
          address: opts.escrowAddress,
          abi,
          functionName: "submitDelivery",
          args: [
            created.escrowId,
            (payload as { root: Hex }).root,
            (payload as { declaredCount: number }).declaredCount,
          ],
          chain: { ...foundry, id: 31337 },
          account: provider,
        }),
      });
    }

    return { escrowId: created.escrowId, evidenceExport };
  }

  it("valid Individual + Merkle bundles; wrong on-chain commitment", async () => {
    const deployment = loadDeployment();
    if (!deployment) {
      console.warn("skip Anvil verifier e2e: no deployment");
      return;
    }
    const rpc = process.env.RPC_URL ?? "http://127.0.0.1:8545";
    const probe = createWalletClient({
      account: privateKeyToAccount(ANVIL_KEY_0),
      chain: { ...foundry, id: 31337 },
      transport: http(rpc, { timeout: 3_000 }),
    }).extend(publicActions);
    try {
      expect(await probe.getChainId()).toBe(31337);
    } catch {
      console.warn("skip Anvil verifier e2e: RPC unreachable");
      return;
    }

    for (const variant of ["individual", "merkle"] as const) {
      const escrowAddress =
        variant === "individual" ? deployment.individualHashEscrow : deployment.merkleRootEscrow;
      const { evidenceExport } = await fundAndSubmit({
        variant,
        escrowAddress,
        mockUSDC: deployment.mockUSDC,
        rpc,
      });

      const ok = await verifyEvidenceBundle({
        json: evidenceExport,
        artifacts: { 0: { bytes: FILE_BYTES } },
        rpcUrl: rpc,
        variantHint: variant,
      });
      expect(ok.overall, `${variant} should be valid`).toBe("valid");
      expect(ok.rpcOk).toBe(true);
      expect(ok.items[0]?.offchain.ok).toBe(true);
      expect(ok.items[0]?.onchain.ok).toBe(true);
      expect(ok.warnings.some((w) => /declaredItemCount/i.test(w))).toBe(true);
    }

    // Off-chain-valid alternate bundle for same Individual contract address but never submitted
    const orphan = makeBundle(deployment.individualHashEscrow, 999_001, 1).evidenceExport;
    const wrongOnchain = await verifyEvidenceBundle({
      json: orphan,
      artifacts: { 0: { bytes: FILE_BYTES } },
      rpcUrl: rpc,
      variantHint: "individual",
    });
    expect(wrongOnchain.items[0]?.offchain.ok).toBe(true);
    expect(wrongOnchain.overall).toBe("invalid");
    expect(wrongOnchain.items[0]?.onchain.ok).toBe(false);
  });
});
