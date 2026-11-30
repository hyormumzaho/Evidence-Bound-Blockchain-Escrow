import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { repoRoot } from "./metadata.js";

export interface AnvilHandle {
  process: ChildProcess;
  rpcUrl: string;
  port: number;
  stop: () => Promise<void>;
}

function foundryEnv(): NodeJS.ProcessEnv {
  const home = process.env.HOME ?? "";
  return {
    ...process.env,
    PATH: `${home}/.foundry/bin:${process.env.PATH ?? ""}`,
  };
}

async function waitForRpc(rpcUrl: string, attempts = 40): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      });
      if (res.ok) return;
    } catch {
      // retry
    }
    await delay(100);
  }
  throw new Error(`Anvil did not become ready at ${rpcUrl}`);
}

export async function startAnvil(port: number, chainId: number): Promise<AnvilHandle> {
  const rpcUrl = `http://127.0.0.1:${port}`;
  // Pin Cancun to match packages/contracts/foundry.toml evm_version.
  const child = spawn(
    "anvil",
    [
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--chain-id",
      String(chainId),
      "--hardfork",
      "cancun",
      "--silent",
    ],
    {
      env: foundryEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });

  try {
    await waitForRpc(rpcUrl);
  } catch (err) {
    child.kill("SIGTERM");
    throw new Error(
      `Failed to start Anvil on port ${port}: ${String(err)}${stderr ? `\n${stderr}` : ""}`,
    );
  }

  return {
    process: child,
    rpcUrl,
    port,
    stop: async () => {
      if (child.killed) return;
      child.kill("SIGTERM");
      await delay(200);
      if (!child.killed) child.kill("SIGKILL");
    },
  };
}

export function ensureForgeBuild(): void {
  execFileSync("forge", ["build", "--root", "packages/contracts"], {
    cwd: repoRoot(),
    env: foundryEnv(),
    stdio: "inherit",
  });
}
