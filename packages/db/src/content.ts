/**
 * Content writes — operations against the content_index projection target.
 *
 * `projectBranchContent` makes one branch's index exactly match the compiled
 * input, but by contentHash diff instead of delete-all-rebuild: unchanged rows
 * keep their updated_at (so caches and "what changed" stay meaningful), missing
 * rows are soft-deleted via the `deleted` flag, and every run records a
 * `compilations` row (git SHA + counts) — all in a single transaction, so the
 * projection stays atomic and deterministic.
 */
import { GraftError } from "@usegraft/contracts";
import { and, eq, or, sql } from "drizzle-orm";
import type { Database } from "./client";
import { diffBranchContent, foreignRemovals, type ChangeSet, type ContentInput } from "./diff";
import { lockContent, publishedFiles, type CurrentFile } from "./revisions";
import { compilations, contentIndex } from "./schema";

export type { ChangeSet, ContentInput } from "./diff";

export interface ProjectOptions {
  branchId?: string;
  /** Git commit the content tree was compiled from; recorded in `compilations`. */
  gitSha?: string | null;
  /**
   * The collections the compiling project's schema knows about. When set,
   * a projection that would soft-delete rows in a collection outside this
   * set aborts with INDEX_OWNERSHIP before writing anything — the signature
   * of two projects sharing one DATABASE_URL, where "make the index match my
   * tree" would silently purge the other project's documents.
   */
  knownCollections?: readonly string[];
  /** Explicit override: prune unknown-collection rows anyway (schema renames, cleanup). */
  pruneUnknown?: boolean;
}

/**
 * Make a branch's index match `rows`. Pass a function to read the tree under
 * the branch's content lock, so a save indexed meanwhile isn't undone by a
 * compile that read the files before it.
 */
export async function projectBranchContent(
  db: Database,
  rows: ContentInput[] | (() => ContentInput[]),
  options: ProjectOptions = {},
): Promise<ChangeSet> {
  return db.transaction(async (tx) => {
    if (typeof rows !== "function") return projectRows(tx, rows, options);
    await lockContent(tx, options.branchId ?? "main");
    return projectRows(tx, rows(), options);
  });
}

/**
 * Project a database-sourced branch from its published revisions, read and
 * written in one transaction under the branch's content lock. Publishing
 * takes the same lock, so a publish can never land between the read and the
 * write and then be projected over with what was read before it.
 */
export async function projectPublishedContent(
  db: Database,
  toRows: (files: CurrentFile[]) => ContentInput[],
  options: ProjectOptions = {},
): Promise<ChangeSet> {
  const branchId = options.branchId ?? "main";
  return db.transaction(async (tx) => {
    await lockContent(tx, branchId);
    const rows = toRows(await publishedFiles(tx, branchId));
    return projectRows(tx, rows, options);
  });
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Make a branch's index match `rows`, inside a caller's transaction. */
export async function projectRows(
  tx: Tx,
  rows: ContentInput[],
  options: ProjectOptions,
): Promise<ChangeSet> {
  const branchId = options.branchId ?? "main";
  const existing = await tx
    .select({
      collection: contentIndex.collection,
      slug: contentIndex.slug,
      contentHash: contentIndex.contentHash,
      sourcePath: contentIndex.sourcePath,
      deleted: contentIndex.deleted,
    })
    .from(contentIndex)
    .where(eq(contentIndex.branchId, branchId));

  const { changes, upserts, removals } = diffBranchContent(existing, rows);

  if (options.knownCollections && !options.pruneUnknown) {
    const foreign = foreignRemovals(removals, options.knownCollections);
    if (foreign.length > 0) {
      // Throwing inside the transaction rolls everything back — the guard
      // is all-or-nothing, same as the projection it protects.
      throw new GraftError({
        code: "INDEX_OWNERSHIP",
        message: `Refusing to project: this would remove every document in collection(s) ${foreign.map((c) => `"${c}"`).join(", ")}, which are not in this project's schema. The index at DATABASE_URL was likely compiled by a different project.`,
        fix: `Each Graft project needs its own database (or branch): point DATABASE_URL at this project's own database, for example a local .env next to graft.config.ts, which overrides any parent .env. If you really own this index (renamed or deleted a collection), re-run with pruneUnknown (CLI: graft compile --prune-unknown).`,
        details: {
          branchId,
          unknownCollections: foreign,
          knownCollections: [...options.knownCollections],
        },
      });
    }
  }

  if (upserts.length > 0) {
    await tx
      .insert(contentIndex)
      .values(upserts.map((row) => ({ ...row, branchId, deleted: false })))
      .onConflictDoUpdate({
        target: [contentIndex.branchId, contentIndex.collection, contentIndex.slug],
        set: {
          data: sql`excluded.data`,
          body: sql`excluded.body`,
          contentHash: sql`excluded.content_hash`,
          sourcePath: sql`excluded.source_path`,
          deleted: false,
          updatedAt: sql`now()`,
        },
      });
  }

  if (removals.length > 0) {
    await tx
      .update(contentIndex)
      .set({ deleted: true, updatedAt: sql`now()` })
      .where(
        and(
          eq(contentIndex.branchId, branchId),
          or(
            ...removals.map((r) =>
              and(eq(contentIndex.collection, r.collection), eq(contentIndex.slug, r.slug)),
            ),
          ),
        ),
      );
  }

  await tx.insert(compilations).values({
    branchId,
    gitSha: options.gitSha ?? null,
    docCount: rows.length,
    added: changes.added.length,
    changed: changes.changed.length,
    removed: changes.removed.length,
  });

  return changes;
}

/** A document on a branch's live index, as much of it as a reference check reads. */
export interface LiveDocument {
  collection: string;
  slug: string;
  sourcePath: string;
  data: Record<string, unknown>;
}

/** Every live document on a branch's index. */
export async function liveDocuments(
  db: Pick<Database, "select">,
  branchId = "main",
): Promise<LiveDocument[]> {
  return db
    .select({
      collection: contentIndex.collection,
      slug: contentIndex.slug,
      sourcePath: contentIndex.sourcePath,
      data: contentIndex.data,
    })
    .from(contentIndex)
    .where(and(eq(contentIndex.branchId, branchId), eq(contentIndex.deleted, false)));
}
