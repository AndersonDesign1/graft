/**
 * Compile authored content into the content_index.
 *
 * `readDocs` walks the content directory, maps each top-level folder to a registered
 * collection, validates every file, and enforces slug uniqueness — surfacing problems
 * as agent-actionable GraftErrors. `compile` then projects the result into Postgres via
 * @usegraft/db's atomic hash-diff projection and reports exactly what changed, recording
 * the git SHA it compiled from (the "git is authoritative" audit trail).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GraftError } from "@usegraft/contracts";
import { scanMdx, type MdxScanCache, type MdxTrust } from "@usegraft/mdx-safety";
import type { AnyCollection } from "@usegraft/core";
// The Postgres functions load on first use (`await import("@usegraft/db")`),
// so compiling a static project never loads drizzle.
import type { Database } from "@usegraft/db";
import { indexRow, resolveGitSha, type CompileResult } from "./compile-static";
import { parseDocument, SLUG_RE, type ProjectedDoc } from "./parse";
import { resolveContained } from "./paths";
import { checkChangedDocuments, findBrokenReferences, type ReferencingDoc } from "./references";
import {
  parseDocuments,
  readSourceFiles,
  refuseExecutable,
  settleDocuments,
  type ReadDocsOptions,
  type SourceFile,
} from "./validate";

/**
 * Where a project's authored content is authoritative.
 *
 * - `git`: the files under `contentDir`. If the index disagrees, the files
 *   win and compile rebuilds it.
 * - `database`: the published revisions in Postgres. Files are a checkout
 *   that `graft pull` writes and `graft push` sends back; compile reads the
 *   revisions and never the files.
 */
export type ContentSource = "git" | "database";

export interface CompileOptions {
  contentDir: string;
  /** Defaults to `git`. */
  source?: ContentSource;
  collections: Record<string, AnyCollection>;
  db: Database;
  branchId?: string;
  /**
   * Git commit recorded with this compilation. Omit to auto-resolve from
   * `contentDir` (tolerant: records null outside a git repo); pass null to skip.
   */
  gitSha?: string | null;
  /**
   * Also remove index rows in collections this schema doesn't know. Off by
   * default: purging unknown collections is the signature of two projects
   * sharing one DATABASE_URL, so projection aborts with INDEX_OWNERSHIP
   * unless this is set (legitimate after a collection rename/delete).
   */
  pruneUnknown?: boolean;
  /**
   * How much of MDX authored bodies may be. Defaults to "restricted", matching
   * MdxBody, so a document that compiles is a document that renders. From
   * `export const mdxTrust` in graft.config.ts.
   */
  mdxTrust?: MdxTrust;
  /** As in ReadDocsOptions: past safety-scan results, for file-sourced compiles. */
  mdxScanCache?: MdxScanCache;
}

/** Read + validate the content tree into normalized docs. Pure of the database. */
export function readDocs(
  contentDir: string,
  collections: Record<string, AnyCollection>,
  options: ReadDocsOptions = {},
): ProjectedDoc[] {
  return validateDocuments(readSourceFiles(contentDir), collections, {
    references: "files",
    ...options,
  });
}

/**
 * Validate authored files into normalized docs: the schema, slug uniqueness,
 * MDX safety and, when asked, references. The same checks whether the files
 * came from a checkout or from Postgres in a database-sourced project, so the
 * two sources can never accept different content. `validateTree` is the same
 * for a caller that can wait.
 */
export function validateDocuments(
  files: Iterable<SourceFile>,
  collections: Record<string, AnyCollection>,
  options: ReadDocsOptions = {},
): ProjectedDoc[] {
  const docs = parseDocuments(files, collections);
  if ((options.mdxTrust ?? "restricted") !== "full") {
    refuseExecutable(
      docs,
      docs.map((doc) => scanMdx(doc.body, options.mdxScanCache)),
    );
  }
  return settleDocuments(docs, collections, options);
}

export async function compile(options: CompileOptions): Promise<CompileResult> {
  const branchId = options.branchId ?? "main";
  const fromDatabase = options.source === "database";
  // A database-sourced index was built from revisions, not from a commit, so
  // the checkout's HEAD would be a false claim about where it came from.
  const gitSha =
    options.gitSha !== undefined
      ? options.gitSha
      : fromDatabase
        ? null
        : resolveGitSha(options.contentDir);
  const project = {
    branchId,
    gitSha,
    knownCollections: Object.keys(options.collections),
    pruneUnknown: options.pruneUnknown,
  };
  const { projectBranchContent, projectPublishedContent } = await import("@usegraft/db");
  if (!fromDatabase) {
    const checks: ReadDocsOptions = { mdxTrust: options.mdxTrust };
    if (options.mdxScanCache) checks.mdxScanCache = options.mdxScanCache;
    let docs: ProjectedDoc[] = [];
    const changes = await projectBranchContent(
      options.db,
      () => {
        docs = readDocs(options.contentDir, options.collections, checks);
        return docs.map(indexRow);
      },
      project,
    );
    return { count: docs.length, docs, changes, gitSha };
  }
  // Read the published revisions and project them under the lock a publish
  // takes, so no publish can land between the read and the write.
  let docs: ProjectedDoc[] = [];
  const changes = await projectPublishedContent(
    options.db,
    (files) => {
      docs = validateDocuments(
        files.map((file) => ({ sourcePath: file.path, raw: file.raw })),
        options.collections,
        { mdxTrust: options.mdxTrust, references: "files" },
      );
      return docs.map(indexRow);
    },
    project,
  );
  return { count: docs.length, docs, changes, gitSha };
}

export interface CompileDocumentsOptions {
  contentDir: string;
  /** The files to project, as `<collection>/<slug>.mdx`. One that no longer exists comes off the index. */
  paths: string[];
  collections: Record<string, AnyCollection>;
  db: Database;
  branchId?: string;
  /** As in CompileOptions: omit to auto-resolve, null to skip. */
  gitSha?: string | null;
  mdxTrust?: MdxTrust;
}

/**
 * Compile a few files of a git-sourced project: what a save needs, where
 * `compile` would read, validate and diff the whole tree to change one row.
 * The files pass the same checks as a compile, references included, and
 * the projection records a compilation like a full one. Documents that were not named are
 * left as they are, so drift elsewhere in the tree waits for `graft compile`.
 * A caller about to write should run `checkChange` first, so a refusal
 * leaves the files as they were; this checks again what was written.
 */
export async function compileDocuments(options: CompileDocumentsOptions): Promise<CompileResult> {
  const branchId = options.branchId ?? "main";
  let docs: ProjectedDoc[] = [];
  const gitSha = options.gitSha !== undefined ? options.gitSha : resolveGitSha(options.contentDir);
  const { projectDocuments } = await import("@usegraft/db");
  const changes = await projectDocuments(
    options.db,
    async (tx) => {
      const written = new Map<string, string | null>();
      for (const sourcePath of new Set(options.paths)) {
        const full = resolveContained(options.contentDir, sourcePath, { label: "Content path" });
        written.set(sourcePath, existsSync(full) ? readFileSync(full, "utf8") : null);
      }
      docs = await checkChange({ ...options, db: tx, branchId, changes: written });
      return { upserts: docs.map(indexRow), removals: [], paths: [...written.keys()] };
    },
    { branchId, gitSha },
  );
  return { count: docs.length, docs, changes, gitSha };
}

export interface CheckChangeOptions {
  contentDir: string;
  collections: Record<string, AnyCollection>;
  /** Each file the change writes, with its new bytes, or null for one it deletes. */
  changes: ReadonlyMap<string, string | null>;
  /** The index to check against. Omitted, the documents in `contentDir` are read instead. */
  db?: Pick<Database, "select">;
  branchId?: string;
  mdxTrust?: MdxTrust;
}

/**
 * Check a change to a few files before it is written: the checks a compile
 * makes of those files, references included, and that no document left as
 * it is ends up pointing at one the change deletes or renames. Throws, so a
 * refused change writes nothing. Returns the changed files' documents.
 *
 * A reference may name a document in the index, or a file in `contentDir`
 * the index has not caught up with yet, such as one a `git pull` brought in:
 * the files are the truth, and the index can be behind them.
 */
export async function checkChange(options: CheckChangeOptions): Promise<ProjectedDoc[]> {
  const changed = new Set(options.changes.keys());
  // The index is the fast way to see what points where, and right for a
  // save. A change that takes a document away is checked against the files:
  // an index behind them (a `git pull` not yet compiled) would miss a
  // document that points at the one going, and refuse over one that no
  // longer does. Deletes and renames are rare; saves are not.
  const indexed = options.db
    ? await (await import("@usegraft/db")).liveDocuments(options.db, options.branchId ?? "main")
    : null;
  const live =
    indexed && !takesADocumentAway(indexed, options)
      ? indexed
      : treeDocuments(options.contentDir, options.collections);
  const files: SourceFile[] = [];
  for (const [sourcePath, raw] of options.changes) {
    if (raw !== null) files.push({ sourcePath, raw });
  }
  return checkChangedDocuments(live, changed, options.collections, (staying) =>
    validateDocuments(files, options.collections, {
      mdxTrust: options.mdxTrust,
      references: {
        has: (key) =>
          staying.has(key) || onDisk(options.contentDir, options.collections, key, changed),
      },
    }),
  );
}

/**
 * Whether a change deletes a document, gives one a new slug, or writes a file
 * the index doesn't hold (so the index can't say what it held before).
 */
function takesADocumentAway(
  indexed: ReferencingDoc[],
  options: Pick<CheckChangeOptions, "changes" | "collections" | "contentDir">,
): boolean {
  const held = new Map(indexed.map((doc) => [doc.sourcePath, `${doc.collection}/${doc.slug}`]));
  for (const [sourcePath, raw] of options.changes) {
    const before = held.get(sourcePath);
    if (before === undefined) {
      if (existsSync(join(options.contentDir, sourcePath))) return true;
      continue;
    }
    if (raw === null) return true;
    const collection = options.collections[sourcePath.split("/")[0] ?? ""];
    if (!collection) continue;
    try {
      const after = parseDocument(raw, collection, sourcePath);
      if (`${after.collection}/${after.slug}` !== before) return true;
    } catch {
      // Refused by the validation that follows, whichever documents it uses.
    }
  }
  return false;
}

/**
 * Refuse to remove files while documents still point at what they hold,
 * before anything is deleted: removing a category its products use would
 * leave a tree `graft compile` refuses. Checked against the files in
 * `contentDir`, which are the truth even when the index is behind them.
 * Throws CONTENT_REFERENCE_NOT_FOUND naming each reference.
 */
export async function checkRemoval(options: {
  contentDir: string;
  collections: Record<string, AnyCollection>;
  paths: string[];
}): Promise<void> {
  const removing = new Set(options.paths);
  const live = treeDocuments(options.contentDir, options.collections);
  const gone = new Set(
    live
      .filter((doc) => removing.has(doc.sourcePath))
      .map((doc) => `${doc.collection}/${doc.slug}`),
  );
  if (gone.size === 0) return;
  const stranded = findBrokenReferences(
    live.filter((doc) => !removing.has(doc.sourcePath)),
    options.collections,
  ).filter((ref) => gone.has(`${ref.to}/${ref.slug}`));
  if (stranded.length === 0) return;
  const listed = stranded
    .slice(0, 10)
    .map((ref) => `${ref.sourcePath} "${ref.field}"`)
    .join("; ");
  const more = stranded.length > 10 ? ` …and ${stranded.length - 10} more` : "";
  throw new GraftError({
    code: "CONTENT_REFERENCE_NOT_FOUND",
    message: `${[...gone].join(", ")} can't be deleted while ${stranded.length} reference(s) point at it: ${listed}${more}.`,
    fix: "Point those fields at another document, or delete those entries first. Nothing was deleted.",
    details: { references: stranded.slice(0, 50), total: stranded.length, removing: [...gone] },
  });
}

/**
 * The documents in the tree as they stand, for a check with no index. A
 * file that doesn't parse is left out: nothing can resolve to it, and it
 * isn't the change being checked.
 */
function treeDocuments(
  contentDir: string,
  collections: Record<string, AnyCollection>,
): ReferencingDoc[] {
  const docs: ReferencingDoc[] = [];
  for (const file of readSourceFiles(contentDir)) {
    const collection = collections[file.sourcePath.split("/")[0] ?? ""];
    if (!collection || collection.authority === "db-authoritative") continue;
    try {
      docs.push(parseDocument(file.raw, collection, file.sourcePath));
    } catch {
      // Left out, as above.
    }
  }
  return docs;
}

/**
 * Whether `collection/slug` is a file in `contentDir`, other than one the
 * change rewrites or deletes. The slug comes from a document, so it must
 * be a slug before any path is built from it.
 */
function onDisk(
  contentDir: string,
  collections: Record<string, AnyCollection>,
  key: string,
  changed: ReadonlySet<string>,
): boolean {
  const slash = key.indexOf("/");
  const collection = key.slice(0, slash);
  const slug = key.slice(slash + 1);
  if (!Object.hasOwn(collections, collection) || !SLUG_RE.test(slug)) return false;
  return [".mdx", ".md"].some((ext) => {
    const sourcePath = `${collection}/${slug}${ext}`;
    return !changed.has(sourcePath) && existsSync(join(contentDir, sourcePath));
  });
}
