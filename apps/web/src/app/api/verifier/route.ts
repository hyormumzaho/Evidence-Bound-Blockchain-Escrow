import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyEvidenceBundle } from "@/lib/verifier/run";
import { jsonError, statusFromError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * POST /api/verifier — independent evidence check (no SIWE, no SQLite).
 * Body: { exportJson, rpcUrl?, variantHint?, artifacts? }
 */
const bodySchema = z.object({
  exportJson: z.union([z.string().min(2), z.record(z.unknown())]),
  rpcUrl: z.union([z.string().url(), z.literal("")]).optional(),
  variantHint: z.enum(["individual", "merkle"]).optional(),
  artifacts: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        kind: z.enum(["file", "url"]),
        base64: z.string().optional(),
        url: z.string().optional(),
      }),
    )
    .optional(),
});

function decodeBase64(b64: string): Uint8Array {
  const buf = Buffer.from(b64, "base64");
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export async function POST(request: Request) {
  try {
    const parsed = bodySchema.parse(await request.json());
    const artifacts: Record<number, { bytes?: Uint8Array; url?: string }> = {};
    for (const a of parsed.artifacts ?? []) {
      if (a.kind === "file") {
        if (!a.base64) throw Object.assign(new Error(`Artifact ${a.index}: missing base64`), { status: 400 });
        artifacts[a.index] = { bytes: decodeBase64(a.base64) };
      } else {
        if (!a.url) throw Object.assign(new Error(`Artifact ${a.index}: missing url`), { status: 400 });
        artifacts[a.index] = { url: a.url };
      }
    }

    const verdict = await verifyEvidenceBundle({
      json: parsed.exportJson,
      artifacts,
      rpcUrl: parsed.rpcUrl || undefined,
      variantHint: parsed.variantHint,
    });

    return NextResponse.json(verdict);
  } catch (err) {
    return jsonError(err instanceof Error ? err.message : "Verify failed", statusFromError(err));
  }
}
