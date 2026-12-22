/**
 * Compile authored content into the content_index.
 *
 * `readDocs` walks the content directory, maps each top-level folder to a registered
 * collection, validates every file, and enforces slug uniqueness — surfacing problems
 * as agent-actionable GraftErrors. `compile` then projects the result into Postgres via
 * @usegraft/db's atomic hash-diff projection and reports exactly what changed, recording
 * the git SHA it compiled from (the "git is authoritative" audit trail).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { GraftError } from "@usegraft/contracts";
import { scanMdx, type MdxScanCache, type MdxTrust } from "@usegraft/mdx-safety";
import { walkContentFiles } from "./content-files";
import type { AnyCollection } from "@usegraft/core";
// The Postgres functions load on first use (`await import("@usegraft/db")`),
// so compiling a static project never loads drizzle.
import type { ChangeSet, Database } from "@usegraft/db";
import { projectStaticContent } from "@usegraft/db/static";
import { parseDocument, SLUG_RE, type ProjectedDoc } from "./parse";
import { resolveContained } from "./paths";
import {
  brokenReferencesError,
  checkChangedDocuments,
  findBrokenReferences,
  type ReferenceTargets,
  type ReferencingDoc,
} from "./references";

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

export interface CompileResult {
  count: number;
  docs: ProjectedDoc[];
  /** What this run did to the index: added / changed / removed keys + unchanged count. */
  changes: ChangeSet;
  /** The commit the content tree was compiled from, when resolvable. */
  gitSha: string | null;
}

export interface ReadDocsOptions {
  /**
   * How much of MDX authored bodies may be. Defaults to "restricted", which is
   * also MdxBody's default, so a document that compiles is a document that
   * renders. Set "full" only where every author has commit access.
   */
  mdxTrust?: MdxTrust;
  /**
   * Refuse a `reference` field whose target doesn't exist, with
   * CONTENT_REFERENCE_NOT_FOUND. `"files"`: the target must be among the
   * files being validated, which is right for a whole tree. A set of
   * `collection/slug` keys: the target may also be one of those, for a
   * caller validating some documents of a larger whole, such as a publish.
   * Omitted, references are not checked: a few files alone can't say
   * whether a target exists. `readDocs` defaults to `"files"`.
   */
  references?: "files" | ReferenceTargets;
  /**
   * Past safety-scan results, so an unchanged body is not parsed again. For
   * local, developer-run commands (`graft check`, `graft compile`); a write
   * path that takes content from someone else leaves it out.
   */
  mdxScanCache?: MdxScanCache;
}

/** One authored file: its path inside the content directory, and its bytes. */
export interface SourceFile {
  /** `<collection>/<slug>.mdx`, forward slashes. */
  sourcePath: string;
  raw: string;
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

/** Every content file under `contentDir`, read once, with its path relative to it. */
export function readSourceFiles(contentDir: string): SourceFile[] {
  if (!existsSync(contentDir) || !statSync(contentDir).isDirectory()) {
    throw new GraftError({
      code: "CONTENT_DIR_NOT_FOUND",
      message: `Content directory not found: ${contentDir}`,
      fix: `Create it (documents live at <contentDir>/<collection>/<slug>.mdx, e.g. content/pages/home.mdx) or pass the correct \`contentDir\` to compile().`,
      details: { contentDir },
    });
  }
  return walkContentFiles(contentDir).map((file) => ({
    sourcePath: relative(contentDir, file).split(sep).join("/"),
    raw: readFileSync(file, "utf8"),
  }));
}

/**
 * Validate authored files into normalized docs: the schema, slug uniqueness,
 * MDX safety and, when asked, references. The same checks whether the files
 * came from a checkout or from Postgres in a database-sourced project, so the
 * two sources can never accept different content.
 */
export function validateDocuments(
  files: Iterable<SourceFile>,
  collections: Record<string, AnyCollection>,
  options: ReadDocsOptions = {},
): ProjectedDoc[] {
  const docs: ProjectedDoc[] = [];
  const seen = new Map<string, string>();
  // Collected rather than thrown per file: an author fixing one document at a
  // time learns the rule slowly and resents it. Same reasoning assertSafeMdx
  // applies within one body, applied across the tree.
  const executable: { sourcePath: string; found: number; first: string }[] = [];
  const unreadable: { sourcePath: string; reason: string }[] = [];
  const mdxTrust: MdxTrust = options.mdxTrust ?? "restricted";

  for (const { sourcePath, raw } of files) {
    const segments = sourcePath.split("/");
    const collectionName = segments.length > 1 ? (segments[0] ?? "") : "";
    const collection = collections[collectionName];
    if (!collection) {
      const known = Object.keys(collections).join(", ") || "(none registered)";
      throw new GraftError({
        code: "COLLECTION_NOT_FOUND",
        message:
          segments.length > 1
            ? `No collection registered for "${collectionName}" (${sourcePath})`
            : `${sourcePath} sits at the content root; documents must live in a collection folder`,
        fix:
          segments.length > 1
            ? `Register it with defineCollection({ name: "${collectionName}", fields: { … } }) and pass it to compile(), or move the file into one of: ${known}.`
            : `Move it to <contentDir>/<collection>/${sourcePath}. Registered collections: ${known}.`,
        details: { sourcePath, collection: collectionName, registered: Object.keys(collections) },
      });
    }

    if (collection.authority === "db-authoritative") {
      throw new GraftError({
        code: "AUTHORITY_MISMATCH",
        message: `${sourcePath} is a file, but collection "${collectionName}" is db-authoritative: its records live in Postgres, not in the content tree.`,
        fix: `Remove the file and write the data through the collection's functions instead (insertRecord via a defineFunction mutation). Files are only for file-authoritative collections.`,
        details: { sourcePath, collection: collectionName, authority: collection.authority },
      });
    }

    const doc = parseDocument(raw, collection, sourcePath);

    // MdxBody refuses executable bodies at render, and content can reach the
    // index without passing a write handler, so that check stays where it is.
    // This one exists so the refusal happens at build time on the authored
    // path, instead of per-request in production on the page itself.
    if (mdxTrust !== "full") {
      const found = scanMdx(doc.body, options.mdxScanCache);
      if ("uncheckable" in found) {
        // Source the checker cannot parse is refused, not waved through: the
        // renderer's parser is not this one, and the gap between them is
        // exactly where executable source would sit.
        unreadable.push({ sourcePath, reason: found.uncheckable });
      } else if (found.length > 0) {
        const first = found[0];
        executable.push({
          sourcePath,
          found: found.length,
          first: first?.line === undefined ? "" : `line ${first.line}`,
        });
      }
    }

    const key = `${doc.collection}/${doc.slug}`;
    const existing = seen.get(key);
    if (existing) {
      throw new GraftError({
        code: "SLUG_NOT_UNIQUE",
        message: `Slug "${doc.slug}" in collection "${doc.collection}" is used by both ${existing} and ${sourcePath}`,
        fix: `Give one a unique \`slug\` in frontmatter, or rename the file.`,
        details: { slug: doc.slug, collection: doc.collection, files: [existing, sourcePath] },
      });
    }
    seen.set(key, sourcePath);
    docs.push(doc);
  }

  if (unreadable.length > 0) {
    const listed = unreadable.map((u) => `${u.sourcePath} (${u.reason})`).join(", ");
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `${unreadable.length} document(s) could not be checked for executable MDX: ${listed}.`,
      fix: "Fix the MDX syntax so it parses. Unparseable source is refused rather than indexed, because the renderer's parser is not this one and the difference between them is where executable source would hide.",
      details: { unreadable },
    });
  }

  if (executable.length > 0) {
    const listed = executable
      .slice(0, 10)
      .map((e) => (e.first === "" ? e.sourcePath : `${e.sourcePath} (${e.first})`))
      .join(", ");
    const more = executable.length > 10 ? ` …and ${executable.length - 10} more` : "";
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `Executable MDX in ${executable.length} document(s): ${listed}${more}.`,
      fix: 'Rendering evaluates `{…}` and `import` as JavaScript on the server, and MdxBody refuses them by default, so these documents would fail per-request rather than here. Write prose, Markdown and components with literal attributes. If every author of this repository has commit access, set `export const mdxTrust = "full"` in graft.config.ts and pass it on with `createGraft({ collections, mdxTrust })`, so `graft.MdxBody` in Next.js evaluates them. `prepareMdx` and `MdxContent` never run a body and refuse `{…}` and `import` at every trust level, so render these documents with `graft.MdxBody`. Code review is the control in that case, which is what ADR 0004 assumes.',
      details: { documents: executable.length, offenders: executable.slice(0, 20) },
    });
  }

  if (options.references !== undefined) {
    const broken = findBrokenReferences(
      docs,
      collections,
      options.references === "files" ? undefined : options.references,
    );
    if (broken.length > 0) throw brokenReferencesError(broken);
  }

  return docs.sort((a, b) =>
    a.collection === b.collection
      ? a.slug.localeCompare(b.slug)
      : a.collection.localeCompare(b.collection),
  );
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
  const docs = validateDocuments(readSourceFiles(options.contentDir), options.collections, checks);
  const gitSha = options.gitSha === undefined ? resolveGitSha(options.contentDir) : options.gitSha;
  const changes = await projectStaticContent(
    docs.map((doc) => ({
      collection: doc.collection,
      slug: doc.slug,
      data: doc.data,
      body: doc.body,
      contentHash: doc.contentHash,
      sourcePath: doc.sourcePath,
    })),
    { path: options.indexPath, gitSha },
  );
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
