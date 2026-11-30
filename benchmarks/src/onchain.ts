import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeFunctionData,
  http,
  type Account,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import {
  buildAgreement,
  hashAgreement,
  toIndividualSubmit,
  toMerkleSubmit,
  type EvidenceExport,
} from "@evidencebound/evidence";
import type { EvidenceLeafFields } from "@evidencebound/shared";
import { loadContractArtifacts } from "./artifacts.js";
import type { ExperimentConfig, GasMetrics, Variant } from "./types.js";

/** Well-known Anvil keys — local mock funds only. */
const ANVIL_KEYS = {
  deployer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  payer: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  provider: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  arbitrator: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
} as const;

type BenchChain = Chain;
type BenchWallet = WalletClient<Transport, BenchChain, Account>;
type BenchPublic = PublicClient<Transport, BenchChain>;

export interface DeployedSuite {
  publicClient: BenchPublic;
  wallets: {
    deployer: BenchWallet;
    payer: BenchWallet;
    provider: BenchWallet;
  };
  accounts: {
    deployer: Account;
    payer: Account;
    provider: Account;
    arbitrator: Account;
  };
  token: Hex;
  individual: Hex;
  merkle: Hex;
  artifacts: ReturnType<typeof loadContractArtifacts>;
}

function leafTuple(fields: EvidenceLeafFields) {
  return {
    schemaVersion: fields.schemaVersion,
    chainId: fields.chainId,
    escrowContract: fields.escrowContract as Hex,
    escrowId: fields.escrowId,
    deliveryVersion: fields.deliveryVersion,
    itemIndex: fields.itemIndex,
    evidenceType: fields.evidenceType as Hex,
    contentHash: fields.contentHash as Hex,
    salt: fields.salt as Hex,
  };
}

export async function deploySuite(rpcUrl: string, chainId: number): Promise<DeployedSuite> {
  const chain: BenchChain = { ...foundry, id: chainId };
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) });

  const accounts = {
    deployer: privateKeyToAccount(ANVIL_KEYS.deployer),
    payer: privateKeyToAccount(ANVIL_KEYS.payer),
    provider: privateKeyToAccount(ANVIL_KEYS.provider),
    arbitrator: privateKeyToAccount(ANVIL_KEYS.arbitrator),
  };

  const wallet = (account: Account): BenchWallet =>
    createWalletClient({ account, chain, transport: http(rpcUrl) });

  const wallets = {
    deployer: wallet(accounts.deployer),
    payer: wallet(accounts.payer),
    provider: wallet(accounts.provider),
  };

  const artifacts = loadContractArtifacts();

  const tokenHash = await wallets.deployer.deployContract({
    abi: artifacts.mockUsdc.abi,
    bytecode: artifacts.mockUsdc.bytecode.object,
    args: [accounts.deployer.address],
  });
  const tokenReceipt = await publicClient.waitForTransactionReceipt({ hash: tokenHash });
  const token = tokenReceipt.contractAddress;
  if (!token) throw new Error("MockUSDC deploy failed");

  const individualHash = await wallets.deployer.deployContract({
    abi: artifacts.individual.abi,
    bytecode: artifacts.individual.bytecode.object,
    args: [token],
  });
  const individualReceipt = await publicClient.waitForTransactionReceipt({ hash: individualHash });
  const individual = individualReceipt.contractAddress;
  if (!individual) throw new Error("IndividualHashEscrow deploy failed");

  const merkleHash = await wallets.deployer.deployContract({
    abi: artifacts.merkle.abi,
    bytecode: artifacts.merkle.bytecode.object,
    args: [token],
  });
  const merkleReceipt = await publicClient.waitForTransactionReceipt({ hash: merkleHash });
  const merkle = merkleReceipt.contractAddress;
  if (!merkle) throw new Error("MerkleRootEscrow deploy failed");

  const mintAmount = 10n ** 18n;
  const mintHash = await wallets.deployer.writeContract({
    address: token,
    abi: artifacts.mockUsdc.abi,
    functionName: "mint",
    args: [accounts.payer.address, mintAmount],
  });
  await publicClient.waitForTransactionReceipt({ hash: mintHash });

  for (const escrow of [individual, merkle]) {
    const approveHash = await wallets.payer.writeContract({
      address: token,
      abi: artifacts.mockUsdc.abi,
      functionName: "approve",
      args: [escrow, mintAmount],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveHash });
  }

  return { publicClient, wallets, accounts, token, individual, merkle, artifacts };
}

export async function openFundedEscrow(input: {
  suite: DeployedSuite;
  variant: Variant;
  config: ExperimentConfig;
  nonceSuffix: string;
}): Promise<{ escrowId: bigint; escrowContract: Hex }> {
  const { suite, variant, config } = input;
  const escrowContract = variant === "individual-hash" ? suite.individual : suite.merkle;
  const abi =
    variant === "individual-hash" ? suite.artifacts.individual.abi : suite.artifacts.merkle.abi;

  const latest = await suite.publicClient.getBlock({ blockTag: "latest" });
  const now = latest.timestamp;
  const deliveryDeadline = now + BigInt(config.escrow.deliveryHorizonSeconds);

  const agreement = buildAgreement({
    agreementNonce: `${config.escrow.agreementNoncePrefix}:${input.nonceSuffix}`,
    amount: config.escrow.amount,
    arbitrator: suite.accounts.arbitrator.address,
    chainId: config.chainId,
    deliveryDeadline: deliveryDeadline.toString(),
    escrowContract,
    payer: suite.accounts.payer.address,
    provider: suite.accounts.provider.address,
    reviewPeriod: config.escrow.reviewPeriodSeconds,
    revisionDeliveryWindow: config.escrow.revisionDeliveryWindowSeconds,
    templateHash: config.escrow.templateHash,
    token: suite.token,
  });
  const agreementHash = hashAgreement(agreement) as Hex;

  const createHash = await suite.wallets.payer.writeContract({
    address: escrowContract,
    abi,
    functionName: "createEscrow",
    args: [
      suite.accounts.provider.address,
      suite.accounts.arbitrator.address,
      BigInt(config.escrow.amount),
      deliveryDeadline,
      BigInt(config.escrow.reviewPeriodSeconds),
      BigInt(config.escrow.revisionDeliveryWindowSeconds),
      agreementHash,
      config.escrow.templateHash,
    ],
  });
  const createReceipt = await suite.publicClient.waitForTransactionReceipt({ hash: createHash });

  let escrowId: bigint | null = null;
  for (const log of createReceipt.logs) {
    try {
      const decoded = decodeEventLog({
        abi,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName === "EscrowCreated" && decoded.args && !Array.isArray(decoded.args)) {
        const args = decoded.args as { escrowId?: bigint };
        if (typeof args.escrowId === "bigint") {
          escrowId = args.escrowId;
          break;
        }
      }
    } catch {
      // not this event
    }
  }
  if (escrowId === null) throw new Error("EscrowCreated event not found");

  const approveHash = await suite.wallets.provider.writeContract({
    address: escrowContract,
    abi,
    functionName: "approveAgreement",
    args: [escrowId, agreementHash],
  });
  await suite.publicClient.waitForTransactionReceipt({ hash: approveHash });

  const fundHash = await suite.wallets.payer.writeContract({
    address: escrowContract,
    abi,
    functionName: "fund",
    args: [escrowId],
  });
  await suite.publicClient.waitForTransactionReceipt({ hash: fundHash });

  return { escrowId, escrowContract };
}

export async function measureSubmitAndVerify(input: {
  suite: DeployedSuite;
  variant: Variant;
  escrowId: bigint;
  escrowContract: Hex;
  evidenceExport: EvidenceExport;
  verifyItemIndex: number;
}): Promise<{
  gas: GasMetrics;
  submitCalldata: Hex;
  verifyCalldata: Hex;
  verifyStatus: number;
  proof: Hex[];
}> {
  const { suite, variant, escrowId, escrowContract, evidenceExport, verifyItemIndex } = input;
  const abi =
    variant === "individual-hash" ? suite.artifacts.individual.abi : suite.artifacts.merkle.abi;

  const leaf = evidenceExport.leaves[verifyItemIndex];
  if (!leaf) throw new Error(`Missing leaf at index ${verifyItemIndex}`);
  const leafArg = leafTuple(leaf.fields);
  const proof = (variant === "merkle-root" ? leaf.proof : []) as Hex[];

  let submitArgs: readonly unknown[];
  let verifyArgs: readonly unknown[];

  if (variant === "individual-hash") {
    const payload = toIndividualSubmit(evidenceExport);
    submitArgs = [escrowId, payload.commitments];
    verifyArgs = [escrowId, leafArg];
  } else {
    const payload = toMerkleSubmit(evidenceExport);
    submitArgs = [escrowId, payload.root, payload.declaredCount];
    verifyArgs = [escrowId, leafArg, proof];
  }

  const submitCalldata = encodeFunctionData({
    abi,
    functionName: "submitDelivery",
    args: submitArgs as never,
  });
  const verifyCalldata = encodeFunctionData({
    abi,
    functionName: "verifyEvidence",
    args: verifyArgs as never,
  });

  const submitGasEstimate = Number(
    await suite.publicClient.estimateContractGas({
      address: escrowContract,
      abi,
      functionName: "submitDelivery",
      args: submitArgs as never,
      account: suite.accounts.provider.address,
    }),
  );

  const submitTxHash = await suite.wallets.provider.writeContract({
    address: escrowContract,
    abi,
    functionName: "submitDelivery",
    args: submitArgs as never,
  });
  const submitReceipt = await suite.publicClient.waitForTransactionReceipt({ hash: submitTxHash });
  const submitTransactionGasUsed = Number(submitReceipt.gasUsed);
  const submitIntrinsicGas = intrinsicGas(submitCalldata);
  const submitExecutionGas = submitTransactionGasUsed - submitIntrinsicGas;

  const verifyGasEstimate = Number(
    await suite.publicClient.estimateContractGas({
      address: escrowContract,
      abi,
      functionName: "verifyEvidence",
      args: verifyArgs as never,
      account: suite.accounts.payer.address,
    }),
  );

  const verifyStatus = Number(
    await suite.publicClient.readContract({
      address: escrowContract,
      abi,
      functionName: "verifyEvidence",
      args: verifyArgs as never,
    }),
  );

  return {
    gas: {
      submitTransactionGasUsed,
      submitIntrinsicGas,
      submitExecutionGas,
      submitGasEstimate,
      verifyGasEstimate,
      submitTxHash,
    },
    submitCalldata,
    verifyCalldata,
    verifyStatus,
    proof,
  };
}

/** EIP-2028 intrinsic gas: 21_000 + 4*zeroBytes + 16*nonzeroBytes of calldata. */
function intrinsicGas(calldata: Hex): number {
  const hex = calldata.slice(2);
  let zero = 0;
  let nonzero = 0;
  for (let i = 0; i < hex.length; i += 2) {
    if (hex.slice(i, i + 2) === "00") zero += 1;
    else nonzero += 1;
  }
  return 21_000 + zero * 4 + nonzero * 16;
}
