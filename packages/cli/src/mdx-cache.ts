/**
 * The MDX safety-scan cache `graft check` and `graft compile` keep between
 * runs, so a body that has not changed is not parsed again.
 *
 * It lives under the user's cache directory, never in the project, so it is
 * never committed and a checkout cannot ship one. One file per content
 * directory: `$XDG_CACHE_HOME/graft/mdx-safety/<hash of the path>.json`.
 * Entries are keyed on the sha256 of the body, and the whole file is dropped
 * when the scanner or any package under it changes version (`mdxScanVersion`).
 * The file also keeps what that version was read from, so a run where nothing
 * was installed since does not resolve every package again.
 *
 * Each save keeps only the bodies that run looked at, so the file stays the
 * size of the project. A missing, unreadable or corrupt file is an empty
 * cache, and a write that fails is ignored: the cache only ever saves time.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { MdxScanCache, MdxScanResult } from "@usegraft/mdx-safety";
import { readScanVersion, scanVersionHolds, type ScanVersion } from "@usegraft/mdx-safety/light";

export interface FileScanCache extends MdxScanCache {
  /** Write the results this run used. Never throws. */
  save(): void;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

export function mdxCacheFile(contentDir: string, env: NodeJS.ProcessEnv = process.env): string {
  const base = env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "graft", "mdx-safety", `${sha256(resolve(contentDir)).slice(0, 32)}.json`);
}

/** A scan result read back from disk, or undefined when it is not one. */
function asResult(value: unknown): MdxScanResult | undefined {
  if (Array.isArray(value)) {
    const nodes = value.filter(
      (node): node is MdxScanResult extends (infer N)[] ? N : never =>
        typeof node === "object" &&
        node !== null &&
        "kind" in node &&
        typeof node.kind === "string",
    );
    return nodes.length === value.length ? nodes : undefined;
  }
  if (typeof value === "object" && value !== null && "uncheckable" in value) {
    return typeof value.uncheckable === "string" ? { uncheckable: value.uncheckable } : undefined;
  }
  return undefined;
}

/** The scanner version a past run stored with its results, or undefined when it is not one. */
function asScanVersion(value: unknown): ScanVersion | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!("version" in value) || typeof value.version !== "string") return undefined;
  if (!("stamps" in value) || typeof value.stamps !== "object" || value.stamps === null) {
    return undefined;
  }
  const stamps: ScanVersion["stamps"] = {};
  for (const [path, stamp] of Object.entries(value.stamps)) {
    if (typeof stamp !== "string" && stamp !== 0) return undefined;
    stamps[path] = stamp;
  }
  return { version: value.version, stamps };
}

interface StoredCache {
  scanner?: ScanVersion;
  results: Map<string, MdxScanResult>;
}

function load(file: string): StoredCache {
  const stored: StoredCache = { results: new Map() };
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return stored;
    const scanner = asScanVersion(parsed);
    if (scanner === undefined) return stored;
    if (!("results" in parsed) || typeof parsed.results !== "object" || parsed.results === null) {
      return stored;
    }
    stored.scanner = scanner;
    for (const [key, value] of Object.entries(parsed.results)) {
      const result = asResult(value);
      if (result !== undefined) stored.results.set(key, result);
    }
  } catch {
    // No file yet, or one we cannot read: start empty.
  }
  return stored;
}

/**
 * The cache for one content directory, or undefined when the scanner's
 * version cannot be read (then every body is scanned, as before).
 */
export function openMdxCache(
  contentDir: string,
  env: NodeJS.ProcessEnv = process.env,
): FileScanCache | undefined {
  const file = mdxCacheFile(contentDir, env);
  const stored = load(file);
  const held = stored.scanner !== undefined && scanVersionHolds(stored.scanner);
  const scanner = held ? stored.scanner : readScanVersion();
  if (!scanner) return undefined;
  const known =
    stored.scanner?.version === scanner.version ? stored.results : new Map<string, MdxScanResult>();
  const used = new Map<string, MdxScanResult>();
  return {
    get(body) {
      const key = sha256(body);
      // One process can compile more than once: `graft content set`, `graft dev`.
      const result = known.get(key) ?? used.get(key);
      if (result !== undefined) used.set(key, result);
      return result;
    },
    set(body, result) {
      used.set(sha256(body), result);
    },
    save() {
      // A command that compiled nothing has nothing to say about the project.
      if (used.size === 0) return;
      try {
        mkdirSync(join(file, ".."), { recursive: true });
        const temp = `${file}.${process.pid}.tmp`;
        writeFileSync(temp, JSON.stringify({ ...scanner, results: Object.fromEntries(used) }));
        renameSync(temp, file);
      } catch {
        // A read-only or full disk only costs the next run its head start.
      }
    },
  };
}
