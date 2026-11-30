import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Abi, Hex } from "viem";
import { repoRoot } from "./metadata.js";

interface ForgeArtifact {
  abi: Abi;
  bytecode: { object: Hex };
}

function loadArtifact(solFile: string, contractName: string): ForgeArtifact {
  const path = join(
    repoRoot(),
    "packages/contracts/out",
    solFile,
    `${contractName}.json`,
  );
  const raw = JSON.parse(readFileSync(path, "utf8")) as ForgeArtifact;
  if (!raw.abi || !raw.bytecode?.object) {
    throw new Error(`Invalid forge artifact: ${path}`);
  }
  return raw;
}

export function loadContractArtifacts() {
  return {
    mockUsdc: loadArtifact("MockUSDC.sol", "MockUSDC"),
    individual: loadArtifact("IndividualHashEscrow.sol", "IndividualHashEscrow"),
    merkle: loadArtifact("MerkleRootEscrow.sol", "MerkleRootEscrow"),
  };
}
