/**
 * One filesystem store for every commitment strategy.
 * Bytes are taken from stat() after the write. This store does not open SQLite.
 * An unreachable mode is a local flag for a later failure test, not a network attack.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

export type RetrievalFailure = "none" | "missing_artifact" | "missing_manifest" | "missing_proof" | "unreachable_storage";

export class LocalEvidenceStore {
  readonly root: string;
  unreachable = false;

  constructor(root: string) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
  }

  resetDelivery(strategy: string, bundleId: string): void {
    rmSync(this.deliveryDir(strategy, bundleId), { recursive: true, force: true });
  }

  private deliveryDir(strategy: string, bundleId: string): string {
    return this.safeJoin(strategy, bundleId);
  }

  private safeJoin(...parts: string[]): string {
    for (const part of parts) {
      if (part.length === 0 || part.includes("..") || part.includes("/") || part.includes("\\") || part.includes("\0")) {
        throw new Error(`Unsafe storage path segment: ${part}`);
      }
    }
    const full = resolve(this.root, ...parts);
    if (full !== this.root && !full.startsWith(this.root + sep)) throw new Error("Path traversal rejected");
    return full;
  }

  private filePath(strategy: string, bundleId: string, name: string): string {
    return this.safeJoin(strategy, bundleId, name);
  }

  /** Write one file and return its size from stat. */
  writeFile(strategy: string, bundleId: string, name: string, bytes: Uint8Array): number {
    if (this.unreachable) {
      const error = new Error("unreachable storage");
      (error as Error & { failure: RetrievalFailure }).failure = "unreachable_storage";
      throw error;
    }
    const path = this.filePath(strategy, bundleId, name);
    mkdirSync(dirname(path), { recursive: true });
    const fd = openSync(path, "w");
    try {
      writeSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return statSync(path).size;
  }

  readFile(strategy: string, bundleId: string, name: string): Buffer {
    if (this.unreachable) {
      const error = new Error("unreachable storage");
      (error as Error & { failure: RetrievalFailure }).failure = "unreachable_storage";
      throw error;
    }
    const path = this.filePath(strategy, bundleId, name);
    if (!existsSync(path)) throw new Error(`not_found:${name}`);
    return readFileSync(path);
  }

  sizeOf(strategy: string, bundleId: string, name: string): number {
    const path = this.filePath(strategy, bundleId, name);
    if (!existsSync(path)) return 0;
    return statSync(path).size;
  }

  exists(strategy: string, bundleId: string, name: string): boolean {
    return existsSync(this.filePath(strategy, bundleId, name));
  }
}

export function artifactName(index: number): string {
  return `artifact-${index}`;
}

export const MANIFEST_FILE = "manifest.json";
export const PROOFS_FILE = "proofs.json";
export const EXPORT_FILE = "export.json";
