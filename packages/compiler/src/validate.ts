/**
 * The checks every authored document passes, apart from who runs the MDX
 * parser.
 *
 * Refusing executable MDX takes a full parse with remark, and loading remark
 * costs more than every other check on a small site. So the checks here take
 * the scan results as an argument: `validateDocuments` (compile.ts) scans in
 * place, and `validateTree` loads the scanner only for a body that needs it.
 * Nothing here may import `@usegraft/mdx-safety` itself as a value.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { relative, sep } from "node:path";
import { GraftError } from "@usegraft/contracts";
import type { AnyCollection } from "@usegraft/core";
import type { MdxScanCache, MdxScanResult, MdxTrust } from "@usegraft/mdx-safety";
import { isPlainMarkdown } from "@usegraft/mdx-safety/light";
import { walkContentFiles } from "./content-files";
import { parseDocument, type ProjectedDoc } from "./parse";
import { brokenReferencesError, findBrokenReferences, type ReferenceTargets } from "./references";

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
 * Parse authored files into documents: each one sits in a registered
 * collection, matches its schema and has a slug of its own. In file order.
 */
export function parseDocuments(
  files: Iterable<SourceFile>,
  collections: Record<string, AnyCollection>,
): ProjectedDoc[] {
  const docs: ProjectedDoc[] = [];
  const seen = new Map<string, string>();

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
  return docs;
}

/**
 * Refuse documents whose bodies run code, or could not be read to tell.
 * `results` holds one scan per document, in the same order.
 *
 * MdxBody refuses executable bodies at render, and content can reach the
 * index without passing a write handler, so that check stays where it is.
 * This one exists so the refusal happens at build time on the authored path,
 * instead of per-request in production on the page itself.
 */
export function refuseExecutable(
  docs: readonly ProjectedDoc[],
  results: readonly MdxScanResult[],
): void {
  // Collected rather than thrown per file: an author fixing one document at a
  // time learns the rule slowly and resents it. Same reasoning assertSafeMdx
  // applies within one body, applied across the tree.
  const executable: { sourcePath: string; found: number; first: string }[] = [];
  const unreadable: { sourcePath: string; reason: string }[] = [];
  for (const [at, { sourcePath }] of docs.entries()) {
    const found = results[at];
    if (found === undefined) throw new Error(`${sourcePath} has no safety scan.`);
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
}

/** Check references when asked, and put the documents in the order every index keeps. */
export function settleDocuments(
  docs: ProjectedDoc[],
  collections: Record<string, AnyCollection>,
  options: ReadDocsOptions,
): ProjectedDoc[] {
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

/**
 * Every body's scan result, loading the MDX parser only when a body needs it:
 * one with no cached result, and something in it that MDX could run.
 */
async function scanBodies(
  bodies: readonly string[],
  cache: MdxScanCache | undefined,
): Promise<MdxScanResult[]> {
  const known = bodies.map((body) => (isPlainMarkdown(body) ? [] : cache?.get(body)));
  if (known.every((result) => result !== undefined)) return known;
  const { scanMdx } = await import("@usegraft/mdx-safety");
  return bodies.map((body, at) => known[at] ?? scanMdx(body, cache));
}

/**
 * `validateDocuments` for a caller that can wait: the same checks, in the
 * same order, without loading the MDX parser when every body has a cached
 * scan.
 */
export async function validateTree(
  files: Iterable<SourceFile>,
  collections: Record<string, AnyCollection>,
  options: ReadDocsOptions = {},
): Promise<ProjectedDoc[]> {
  const docs = parseDocuments(files, collections);
  if ((options.mdxTrust ?? "restricted") !== "full") {
    refuseExecutable(
      docs,
      await scanBodies(
        docs.map((doc) => doc.body),
        options.mdxScanCache,
      ),
    );
  }
  return settleDocuments(docs, collections, options);
}
