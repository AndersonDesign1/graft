/**
 * Compiling a static project: the files into a SQLite artifact, with no
 * database and no environment. Kept apart from compile.ts, which loads the
 * MDX parser, so a repeat `graft compile` starts without it.
 */
import { execFileSync } from "node:child_process";
import type { ChangeSet } from "@usegraft/contracts";
import type { AnyCollection } from "@usegraft/core";
import { projectStaticContent } from "@usegraft/db/static";
import type { MdxScanCache, MdxTrust } from "@usegraft/mdx-safety";
import type { ProjectedDoc } from "./parse";
import { readSourceFiles, validateTree, type ReadDocsOptions } from "./validate";

export interface CompileResult {
  count: number;
  docs: ProjectedDoc[];
  /** What this run did to the index: added / changed / removed keys + unchanged count. */
  changes: ChangeSet;
  /** The commit the content tree was compiled from, when resolvable. */
  gitSha: string | null;
}

export function indexRow(doc: ProjectedDoc) {
  return {
    collection: doc.collection,
    slug: doc.slug,
    data: doc.data,
    body: doc.body,
    contentHash: doc.contentHash,
    sourcePath: doc.sourcePath,
  };
}

export interface CompileStaticOptions {
  contentDir: string;
  collections: Record<string, AnyCollection>;
  /** Artifact path, e.g. <project>/.graft/index.db. */
  indexPath: string;
  /** As in CompileOptions: omit to auto-resolve, null to skip. */
  gitSha?: string | null;
  /**
   * How much of MDX authored bodies may be. Defaults to "restricted", matching
   * MdxBody, so a document that compiles is a document that renders. From
   * `export const mdxTrust` in graft.config.ts.
   */
  mdxTrust?: MdxTrust;
  /** As in ReadDocsOptions: past safety-scan results. */
  mdxScanCache?: MdxScanCache;
  /**
   * Refuse a tree with a reference that points at nothing, as `graft compile`
   * does. Default true. A caller that checked its own change with
   * `checkChange` passes false, so a reference already broken elsewhere in
   * the tree doesn't refuse a save that didn't break it.
   */
  references?: boolean;
}

/**
 * The static-mode sibling of `compile`: same validate step (readDocs), but the
 * projection target is the SQLite artifact — no database, no env. Branching is
 * git's job here, so there is no branchId; the artifact records "main".
 */
export async function compileStatic(options: CompileStaticOptions): Promise<CompileResult> {
  const checks: ReadDocsOptions = { mdxTrust: options.mdxTrust };
  if (options.references !== false) checks.references = "files";
  if (options.mdxScanCache) checks.mdxScanCache = options.mdxScanCache;
  const docs = await validateTree(readSourceFiles(options.contentDir), options.collections, checks);
  const gitSha = options.gitSha === undefined ? resolveGitSha(options.contentDir) : options.gitSha;
  const changes = await projectStaticContent(docs.map(indexRow), {
    path: options.indexPath,
    gitSha,
  });
  return { count: docs.length, docs, changes, gitSha };
}

/** HEAD commit of the repo containing `cwd`, or null (no git, no repo — never throws). */
export function resolveGitSha(cwd: string): string | null {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}
