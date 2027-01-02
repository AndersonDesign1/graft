/**
 * Which scanner a cached MDX scan came from: this package and every parser it
 * runs, by version.
 *
 * Loads none of the parsers: a caller with every body cached asks this and
 * never scans.
 */
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageRoot } from "../package-root";

/**
 * The packages the scan runs. Every package they depend on, however deep,
 * decides what a scan finds too (micromark and each of its extensions are
 * versioned on their own), so the version covers the whole tree under them.
 */
const SCANNER_ROOTS = ["unified", "remark-parse", "remark-gfm", "remark-mdx", "unist-util-visit"];

let version: { value: string | null } | undefined;

/**
 * This scanner and every package it runs, as one string: this package's name
 * and version, then a hash of every `name@version` under the scanner's own
 * dependencies. A cache keyed on it drops its entries when any of them
 * changes. Null when a version cannot be read, which means a cache must not
 * be used.
 */
export function mdxScanVersion(): string | null {
  version ??= { value: readScanVersion()?.version ?? null };
  return version.value;
}

/**
 * When something last changed at a path: its inode and change time, or 0 when
 * nothing is there. The change time, because npm unpacks every file with the
 * same modified time.
 */
type Stamp = string | 0;

/** A scanner version, and what to look at to know it still holds. */
export interface ScanVersion {
  version: string;
  /**
   * The package.json files the version was read from, and the node_modules
   * directories searched on the way. Installing, replacing or removing a
   * package changes one of them.
   */
  stamps: Record<string, Stamp>;
}

function stampOf(path: string): Stamp {
  const stat = statSync(path, { throwIfNoEntry: false });
  return stat === undefined ? 0 : `${stat.ino}:${stat.ctimeMs}`;
}

/** `mdxScanVersion`, with the stamps that let a later run reuse it. */
export function readScanVersion(): ScanVersion | null {
  const found = walkPackages();
  if (found === null) return null;
  return {
    version: scanVersionOf(found.ids),
    stamps: Object.fromEntries([...found.paths].map((path) => [path, stampOf(path)])),
  };
}

/**
 * Whether a version an earlier run read is still this scanner's. Reading it
 * again means resolving about seventy packages; this is one stat for each.
 */
export function scanVersionHolds(past: ScanVersion): boolean {
  // Another copy of this package has parsers of its own.
  if (!(ownPackageFile() in past.stamps)) return false;
  try {
    return Object.entries(past.stamps).every(([path, stamp]) => stampOf(path) === stamp);
  } catch {
    // Not a path, or not one this user may look at: read the version again.
    return false;
  }
}

/** A version string for a list of `name@version` entries; order does not matter. */
export function scanVersionOf(packages: readonly string[]): string {
  const [own = "", ...rest] = packages;
  const digest = createHash("sha256")
    .update([...new Set(rest)].sort().join("\n"))
    .digest("hex")
    .slice(0, 16);
  return `${own} parsers:${digest}`;
}

/**
 * `name@version` for this package, then for every package under the scanner's
 * dependencies, found the way Node resolves them. Null when one cannot be read.
 */
export function mdxScanPackages(): string[] | null {
  return walkPackages()?.ids ?? null;
}

const ownPackageFile = (): string => join(packageRoot(import.meta.url), "package.json");

/** The node_modules directories Node searches for a package imported from `dir`, nearest first. */
function* searchedFrom(dir: string): Generator<string> {
  for (let at = dir; ; at = dirname(at)) {
    yield join(at, "node_modules");
    if (at === dirname(at)) return;
  }
}

/** Every package under the scanner, and the paths that decided which ones those are. */
function walkPackages(): { ids: string[]; paths: Set<string> } | null {
  // findPackageJSON landed in Node 22.14; the CLI's floor is 22.16, but a
  // library caller on an older Node simply gets no cache.
  if (!("findPackageJSON" in nodeModule) || typeof nodeModule.findPackageJSON !== "function") {
    return null;
  }
  const find = nodeModule.findPackageJSON;
  try {
    const own = pathToFileURL(ownPackageFile()).href;
    const scanner = readPackage(own).id;
    // Bundled into an app, the nearest package.json is the app's, and its
    // version says nothing about the scanner's.
    if (!scanner.startsWith("@usegraft/core@")) return null;
    const ids = [scanner];
    const paths = new Set([ownPackageFile()]);
    const seen = new Set<string>();
    const queue = SCANNER_ROOTS.map((name) => ({ name, from: own }));
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      const path = find(next.name, next.from);
      if (path === undefined) return null;
      for (const dir of searchedFrom(dirname(fileURLToPath(next.from)))) {
        paths.add(dir);
        if (path.startsWith(`${dir}${sep}`)) break;
      }
      // The real path, not pnpm's symlink, so the next package resolves from
      // where this one actually sits.
      const real = realpathSync(path);
      const url = pathToFileURL(real).href;
      if (seen.has(url)) continue;
      seen.add(url);
      paths.add(real);
      const pkg = readPackage(url);
      ids.push(pkg.id);
      for (const name of pkg.dependencies) queue.push({ name, from: url });
    }
    return { ids, paths };
  } catch {
    return null;
  }
}

/** The two things the version needs from a package.json. */
interface PackageInfo {
  /** `name@version`. */
  id: string;
  dependencies: string[];
}

function readPackage(url: string): PackageInfo {
  const pkg: unknown = JSON.parse(readFileSync(new URL(url), "utf8"));
  if (typeof pkg !== "object" || pkg === null || !("name" in pkg) || !("version" in pkg)) {
    throw new Error(`${url} has no name or version`);
  }
  const dependencies =
    "dependencies" in pkg && typeof pkg.dependencies === "object" && pkg.dependencies !== null
      ? Object.keys(pkg.dependencies)
      : [];
  return { id: `${String(pkg.name)}@${String(pkg.version)}`, dependencies };
}
