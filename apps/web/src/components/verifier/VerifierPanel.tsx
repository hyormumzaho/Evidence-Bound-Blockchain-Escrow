"use client";

import { useState } from "react";
import type { BundleVerdict } from "@/lib/verifier/run";

function overallClass(overall: BundleVerdict["overall"]) {
  if (overall === "valid") return "border-emerald-300 bg-emerald-50 text-emerald-950";
  if (overall === "incomplete") return "border-amber-300 bg-amber-50 text-amber-950";
  return "border-red-300 bg-red-50 text-red-950";
}

export function VerifierPanel() {
  const [jsonText, setJsonText] = useState("");
  const [rpcUrl, setRpcUrl] = useState("http://127.0.0.1:8545");
  const [variantHint, setVariantHint] = useState<"" | "individual" | "merkle">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<BundleVerdict | null>(null);
  const [artifactFiles, setArtifactFiles] = useState<Record<number, File>>({});
  const [artifactUrls, setArtifactUrls] = useState<Record<number, string>>({});

  async function onFileBundle(file: File | null) {
    if (!file) return;
    setJsonText(await file.text());
    setVerdict(null);
    setError(null);
  }

  async function runVerify() {
    setBusy(true);
    setError(null);
    setVerdict(null);
    try {
      let exportJson: unknown = jsonText;
      try {
        exportJson = JSON.parse(jsonText);
      } catch {
        throw new Error("Bundle is not valid JSON");
      }

      const artifacts: Array<{
        index: number;
        kind: "file" | "url";
        base64?: string;
        url?: string;
      }> = [];

      for (const [idx, file] of Object.entries(artifactFiles)) {
        const buf = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]!);
        artifacts.push({
          index: Number(idx),
          kind: "file",
          base64: btoa(binary),
        });
      }
      for (const [idx, url] of Object.entries(artifactUrls)) {
        if (url.trim()) {
          artifacts.push({ index: Number(idx), kind: "url", url: url.trim() });
        }
      }

      const res = await fetch("/api/verifier", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exportJson,
          rpcUrl: rpcUrl || undefined,
          variantHint: variantHint || undefined,
          artifacts,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Verify failed");
      setVerdict(body as BundleVerdict);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verify failed");
    } finally {
      setBusy(false);
    }
  }

  const leafCount =
    verdict?.exportMeta.leafCount ??
    (() => {
      try {
        return (JSON.parse(jsonText)?.leaves?.length as number) || 0;
      } catch {
        return 0;
      }
    })();

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--card)] p-6 shadow-sm">
        <h1 className="text-2xl font-semibold">Independent evidence verifier</h1>
        <p className="text-sm text-[var(--muted)]">
          No SIWE. No SQLite. Upload an export bundle from Stage 3.7. Optionally attach file bytes or URL
          strings to rehash content. On-chain checks use public RPC only.
        </p>
        <p className="text-xs text-[var(--muted)]">
          Membership / commitment match ≠ work quality. declaredItemCount is not proven by the Merkle root.
          URL commitments bind the URL string, not fetched page bytes.
        </p>

        <label className="block text-sm">
          Export JSON
          <textarea
            className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[#f7fafb] p-3 font-mono text-xs"
            rows={10}
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
            placeholder='{"schema":"evidencebound.evidence-export.v1", ...}'
          />
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-sm">
          Load JSON file
          <input
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => void onFileBundle(e.target.files?.[0] ?? null)}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            RPC URL
            <input
              className="mt-1 w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
              value={rpcUrl}
              onChange={(e) => setRpcUrl(e.target.value)}
            />
          </label>
          <label className="text-sm">
            Variant hint (if contract unknown)
            <select
              className="mt-1 w-full rounded-lg border border-[var(--border)] px-3 py-2 text-sm"
              value={variantHint}
              onChange={(e) => setVariantHint(e.target.value as "" | "individual" | "merkle")}
            >
              <option value="">Auto from local deployments</option>
              <option value="individual">individual</option>
              <option value="merkle">merkle</option>
            </select>
          </label>
        </div>

        {leafCount > 0 && (
          <div className="space-y-2 rounded-xl border border-dashed border-[var(--border)] p-3">
            <p className="text-sm font-medium">Optional artifacts (by item index)</p>
            {Array.from({ length: Math.min(leafCount, 20) }, (_, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="w-16 font-mono">#{i}</span>
                <input
                  type="file"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    setArtifactFiles((prev) => {
                      const next = { ...prev };
                      if (f) next[i] = f;
                      else delete next[i];
                      return next;
                    });
                  }}
                />
                <input
                  className="min-w-[12rem] flex-1 rounded border border-[var(--border)] px-2 py-1"
                  placeholder="or URL string for urlReference"
                  value={artifactUrls[i] ?? ""}
                  onChange={(e) =>
                    setArtifactUrls((prev) => ({
                      ...prev,
                      [i]: e.target.value,
                    }))
                  }
                />
              </div>
            ))}
          </div>
        )}

        <button
          type="button"
          disabled={busy || !jsonText.trim()}
          onClick={() => void runVerify()}
          className="rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? "Verifying…" : "Verify bundle"}
        </button>
        {error && <p className="text-sm text-red-700">{error}</p>}
      </section>

      {verdict && (
        <section className={`space-y-3 rounded-2xl border p-6 ${overallClass(verdict.overall)}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold uppercase tracking-wide">{verdict.overall}</h2>
            <span className="text-xs font-mono">
              variant={verdict.variant} · rpc={verdict.rpcOk ? "ok" : "down"}
            </span>
          </div>
          <p className="text-sm">{verdict.summary}</p>
          <dl className="grid gap-2 text-xs sm:grid-cols-2">
            <div>
              <dt className="opacity-70">chainId / escrowId / deliveryVersion</dt>
              <dd className="font-mono">
                {verdict.exportMeta.chainId} / {verdict.exportMeta.escrowId} /{" "}
                {verdict.exportMeta.deliveryVersion}
              </dd>
            </div>
            <div>
              <dt className="opacity-70">escrowContract</dt>
              <dd className="break-all font-mono">{verdict.exportMeta.escrowContract}</dd>
            </div>
            <div>
              <dt className="opacity-70">manifestHash</dt>
              <dd className="break-all font-mono">{verdict.exportMeta.manifestHash}</dd>
            </div>
            <div>
              <dt className="opacity-70">export root / on-chain root</dt>
              <dd className="break-all font-mono">
                {verdict.exportMeta.root}
                {verdict.onChainRootOrBundle ? ` · ${verdict.onChainRootOrBundle}` : ""}
              </dd>
            </div>
            <div>
              <dt className="opacity-70">declaredItemCount (not proven by root)</dt>
              <dd className="font-mono">
                {verdict.exportMeta.declaredItemCount} (leaves {verdict.exportMeta.leafCount})
              </dd>
            </div>
          </dl>
          {verdict.warnings.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs">
              {verdict.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          <ul className="space-y-2">
            {verdict.items.map((item) => (
              <li
                key={item.index}
                className="rounded-xl border border-black/10 bg-white/60 p-3 text-xs text-[var(--fg)]"
              >
                <p className="font-medium">
                  Item #{item.index} · {item.evidenceType}
                </p>
                <p className="mt-1 break-all font-mono">leaf {item.leafHash}</p>
                <p className="mt-1">
                  Off-chain: {item.offchain.ok ? "OK" : "FAIL"} ({String(item.offchain.status)})
                  {item.offchain.message ? ` — ${item.offchain.message}` : ""}
                </p>
                <p className="text-[var(--muted)]">{item.offchain.contentNote}</p>
                <p className="mt-1">
                  On-chain:{" "}
                  {item.onchain.ok === null
                    ? "skipped/incomplete"
                    : item.onchain.ok
                      ? "OK"
                      : "FAIL"}
                  {item.onchain.status !== null ? ` (status ${item.onchain.status})` : ""}
                  {item.onchain.message ? ` — ${item.onchain.message}` : ""}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
