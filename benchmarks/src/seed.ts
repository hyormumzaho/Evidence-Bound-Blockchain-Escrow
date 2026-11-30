import { createHash } from "node:crypto";
import type { Hex } from "@evidencebound/shared";

/** Deterministic bytes from seed + label. Not a CSPRNG — experiment fixture only. */
export function seededBytes(seed: string, label: string, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let offset = 0;
  let counter = 0;
  while (offset < length) {
    const block = createHash("sha256")
      .update(seed, "utf8")
      .update("\0")
      .update(label, "utf8")
      .update("\0")
      .update(String(counter), "utf8")
      .digest();
    const take = Math.min(block.length, length - offset);
    out.set(block.subarray(0, take), offset);
    offset += take;
    counter += 1;
  }
  return out;
}

export function seededHex32(seed: string, label: string): Hex {
  const bytes = seededBytes(seed, label, 32);
  return (`0x${Buffer.from(bytes).toString("hex")}`) as Hex;
}
