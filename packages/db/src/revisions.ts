/**
 * Authored content in a database-sourced project: drafts, publishing and the
 * revisions behind them.
 *
 * Each path has one head row holding its live revision and its draft. Every
 * write locks that row first, so the version check and the write it guards
 * are one compare-and-swap: two tabs, two people or an agent saving the same
 * document are serialised, and the loser hears about it instead of silently
 * overwriting. There is one draft per document, shared by everyone, as in a
 * hosted CMS; each revision records who wrote it.
 *
 * Versions are computed by the caller (the git blob SHA of the bytes, as on
 * every content store), so this module never has to agree with the compiler
 * on hashing.
 */
import type { ChangeSet } from "@usegraft/contracts";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, like, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "./client";
import { liveDocuments, projectRows, type LiveDocument, type ProjectOptions } from "./content";
import type { ContentInput } from "./diff";
import { projectDocumentsIn } from "./project";
import { contentHeads, contentMirror, contentReviews, contentRevisions } from "./schema";

/** Who wrote a revision. Established by the server, never by the request. */
export interface RevisionActor {
  id: string;
  name?: string;
  email?: string;
  kind?: "human" | "agent";
}

export interface RevisionRef {
  id: string;
  /** Null: this revision deletes the file. */
  raw: string | null;
  version: string | null;
  actorId: string;
  actorName: string | null;
  updatedAt: Date;
}

export interface HeadState {
  path: string;
  published: RevisionRef | null;
  draft: RevisionRef | null;
}

export interface CurrentFile {
  path: string;
  raw: string;
  version: string;
}

/** The version someone editing this path starts from: the draft, else the live one. */
export function currentVersion(head: HeadState | undefined): string | null {
  if (!head) return null;
  return head.draft ? head.draft.version : (head.published?.version ?? null);
}

/** The live version of a path; null when it was never published or the live revision deletes it. */
export function publishedVersion(head: HeadState | undefined): string | null {
  return head?.published?.version ?? null;
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Database | Tx;

const published = alias(contentRevisions, "published");
const draft = alias(contentRevisions, "draft");

function headSelect(db: Reader) {
  return db
    .select({
      path: contentHeads.path,
      pId: published.id,
      pRaw: published.raw,
      pVersion: published.version,
      pActorId: published.actorId,
      pActorName: published.actorName,
      pUpdatedAt: published.updatedAt,
      dId: draft.id,
      dRaw: draft.raw,
      dVersion: draft.version,
      dActorId: draft.actorId,
      dActorName: draft.actorName,
      dUpdatedAt: draft.updatedAt,
    })
    .from(contentHeads)
    .leftJoin(published, eq(published.id, contentHeads.publishedId))
    .leftJoin(draft, eq(draft.id, contentHeads.draftId));
}

type HeadRow = Awaited<ReturnType<ReturnType<typeof headSelect>["execute"]>>[number];

function toHead(row: HeadRow): HeadState {
  return {
    path: row.path,
    published:
      row.pId === null
        ? null
        : {
            id: row.pId,
            raw: row.pRaw,
            version: row.pVersion,
            actorId: row.pActorId as string,
            actorName: row.pActorName,
            updatedAt: row.pUpdatedAt as Date,
          },
    draft:
      row.dId === null
        ? null
        : {
            id: row.dId,
            raw: row.dRaw,
            version: row.dVersion,
            actorId: row.dActorId as string,
            actorName: row.dActorName,
            updatedAt: row.dUpdatedAt as Date,
          },
  };
}

/** Heads for some paths, or every path under a prefix (`products/`), or all of them. */
export async function readHeads(
  db: Reader,
  branchId: string,
  scope: { paths?: string[]; prefix?: string } = {},
): Promise<HeadState[]> {
  if (scope.paths && scope.paths.length === 0) return [];
  const rows = await headSelect(db)
    .where(
      and(
        eq(contentHeads.branchId, branchId),
        scope.paths ? inArray(contentHeads.path, scope.paths) : undefined,
        scope.prefix ? like(contentHeads.path, `${escapeLike(scope.prefix)}%`) : undefined,
      ),
    )
    .orderBy(asc(contentHeads.path));
  return rows.map(toHead);
}

export async function readHead(
  db: Reader,
  branchId: string,
  path: string,
): Promise<HeadState | undefined> {
  return (await readHeads(db, branchId, { paths: [path] }))[0];
}

/** What an editor sees under a prefix: each path's draft, else its live revision, without deletions. */
export async function currentFiles(
  db: Reader,
  branchId: string,
  prefix?: string,
): Promise<CurrentFile[]> {
  const heads = await readHeads(db, branchId, prefix ? { prefix } : {});
  const files: CurrentFile[] = [];
  for (const head of heads) {
    const rev = head.draft ?? head.published;
    if (rev?.raw != null && rev.version) {
      files.push({ path: head.path, raw: rev.raw, version: rev.version });
    }
  }
  return files;
}

/** Every live file on a branch: what `graft compile` and `graft pull` read. */
export async function publishedFiles(db: Reader, branchId: string): Promise<CurrentFile[]> {
  const rows = await db
    .select({ path: contentHeads.path, raw: published.raw, version: published.version })
    .from(contentHeads)
    .innerJoin(published, eq(published.id, contentHeads.publishedId))
    .where(and(eq(contentHeads.branchId, branchId), isNotNull(published.raw)))
    .orderBy(asc(contentHeads.path));
  return rows.map((row) => ({
    path: row.path,
    raw: row.raw as string,
    version: row.version as string,
  }));
}

export interface WriteDraftInput {
  branchId: string;
  path: string;
  /** Null deletes the file in the draft. */
  raw: string | null;
  /** The version of `raw`; null with a deletion. */
  version: string | null;
  actor: RevisionActor;
  /**
   * The version the writer read. A string or null must equal the current
   * version or nothing is written; omitted writes unconditionally.
   */
  baseVersion?: string | null;
  /**
   * Saves by the same person within this many milliseconds of their last one
   * update that draft in place, so history shows sittings, not keystrokes.
   */
  coalesceMs?: number;
}

export type WriteDraftResult =
  | { ok: true; version: string | null }
  | { ok: false; current: string | null };

const DEFAULT_COALESCE_MS = 10 * 60 * 1000;

/**
 * Serialise everything that changes what a branch has published: publishing,
 * importing, and a compile from the revisions. Held to the end of the
 * transaction. Saving drafts doesn't take it, so editing is never blocked.
 */
export async function lockContent(tx: Tx, branchId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`graft-content:${branchId}`}))`);
}

/**
 * Lock the heads of some paths, creating the ones that are new, and read them.
 *
 * Always in path order, so two transactions that touch the same documents
 * wait for each other instead of deadlocking. One statement per path both
 * creates and locks: with an insert that does nothing on conflict and a
 * separate `for update`, a discard could delete the row between the two, and
 * the caller would go on without a head.
 */
async function lockHeads(
  tx: Tx,
  branchId: string,
  paths: Iterable<string>,
): Promise<Map<string, HeadState>> {
  const ordered = [...new Set(paths)].sort();
  for (const path of ordered) {
    await tx
      .insert(contentHeads)
      .values({ branchId, path })
      .onConflictDoUpdate({
        target: [contentHeads.branchId, contentHeads.path],
        set: { path: sql`excluded.path` },
      });
  }
  const heads = await readHeads(tx, branchId, { paths: ordered });
  return new Map(heads.map((head) => [head.path, head]));
}

/** `lockHeads` for one path. */
async function lockHead(tx: Tx, branchId: string, path: string): Promise<HeadState> {
  return headOf(await lockHeads(tx, branchId, [path]), path);
}

/** A head `lockHeads` returned. */
function headOf(heads: ReadonlyMap<string, HeadState>, path: string): HeadState {
  const head = heads.get(path);
  if (!head) throw new Error(`no head was locked for ${path}`); // unreachable: lockHeads creates every path it is given
  return head;
}

/**
 * The live version each draft was started from, by draft id. A draft's
 * parents are the drafts it was written over, back to the revision that was
 * live when the first of them began. A draft with none has no entry.
 */
async function draftBases(db: Reader, draftIds: string[]): Promise<Map<string, string | null>> {
  if (draftIds.length === 0) return new Map();
  const rows = await db.execute<{ draft: string; version: string | null }>(sql`
    with recursive chain as (
      select id as draft, parent_id, version, published_at
      from ${contentRevisions}
      where ${inArray(contentRevisions.id, draftIds)}
      union all
      select chain.draft, parent.parent_id, parent.version, parent.published_at
      from chain
      join ${contentRevisions} parent on parent.id = chain.parent_id
      where chain.published_at is null
    )
    select draft, version from chain where published_at is not null
  `);
  return new Map([...rows].map((row) => [row.draft, row.version]));
}

/**
 * The paths whose live version changed after their draft began, such as by a
 * `graft push`, to something other than what the draft holds. Publishing one
 * would undo that change, so it needs a decision.
 */
async function conflictingPaths(db: Reader, heads: HeadState[]): Promise<Set<string>> {
  const bases = await draftBases(
    db,
    heads.flatMap((head) => (head.draft ? [head.draft.id] : [])),
  );
  return new Set(
    heads
      .filter((head) => {
        if (!head.draft) return false;
        const live = publishedVersion(head);
        return (bases.get(head.draft.id) ?? null) !== live && head.draft.version !== live;
      })
      .map((head) => head.path),
  );
}

async function dropHeadIfEmpty(tx: Tx, branchId: string, path: string): Promise<void> {
  await tx
    .delete(contentHeads)
    .where(
      and(
        eq(contentHeads.branchId, branchId),
        eq(contentHeads.path, path),
        isNull(contentHeads.publishedId),
        isNull(contentHeads.draftId),
      ),
    );
}

/** Save a draft. Refused (nothing written) when `baseVersion` is stale. */
export async function writeDraft(db: Database, input: WriteDraftInput): Promise<WriteDraftResult> {
  const coalesceMs = input.coalesceMs ?? DEFAULT_COALESCE_MS;
  return db.transaction(async (tx) => {
    const head = await lockHead(tx, input.branchId, input.path);
    const current = currentVersion(head);
    if (input.baseVersion !== undefined && input.baseVersion !== current) {
      await dropHeadIfEmpty(tx, input.branchId, input.path);
      return { ok: false, current } as const;
    }
    if (input.version === current) {
      await dropHeadIfEmpty(tx, input.branchId, input.path);
      return { ok: true, version: input.version } as const;
    }

    const where = and(eq(contentHeads.branchId, input.branchId), eq(contentHeads.path, input.path));

    // Back to exactly what is live: there is nothing left to publish.
    if (input.version === publishedVersion(head) && head.published) {
      await tx
        .update(contentHeads)
        .set({ draftId: null, updatedAt: sql`now()` })
        .where(where);
      await withdrawFromReviews(tx, input.branchId, [input.path]);
      return { ok: true, version: input.version } as const;
    }
    // Deleting something that was only ever a draft.
    if (input.raw === null && !head.published) {
      await tx
        .update(contentHeads)
        .set({ draftId: null, updatedAt: sql`now()` })
        .where(where);
      await dropHeadIfEmpty(tx, input.branchId, input.path);
      await withdrawFromReviews(tx, input.branchId, [input.path]);
      return { ok: true, version: null } as const;
    }

    const sameSitting =
      head.draft !== null &&
      head.draft.actorId === input.actor.id &&
      Date.now() - head.draft.updatedAt.getTime() < coalesceMs;
    if (sameSitting && head.draft) {
      await tx
        .update(contentRevisions)
        .set({ raw: input.raw, version: input.version, updatedAt: sql`now()` })
        .where(eq(contentRevisions.id, head.draft.id));
      await tx
        .update(contentHeads)
        .set({ updatedAt: sql`now()` })
        .where(where);
      return { ok: true, version: input.version } as const;
    }

    const [row] = await tx
      .insert(contentRevisions)
      .values({
        branchId: input.branchId,
        path: input.path,
        raw: input.raw,
        version: input.version,
        parentId: head.draft?.id ?? head.published?.id ?? null,
        actorKind: input.actor.kind ?? "human",
        actorId: input.actor.id,
        actorName: input.actor.name ?? null,
        actorEmail: input.actor.email ?? null,
      })
      .returning({ id: contentRevisions.id });
    await tx
      .update(contentHeads)
      .set({ draftId: row?.id ?? null, updatedAt: sql`now()` })
      .where(where);
    return { ok: true, version: input.version } as const;
  });
}

export interface PublishDraftsInput {
  branchId: string;
  /**
   * Each path with the draft version the caller validated. `resolve` settles
   * a conflict: `mine` publishes the draft over the newer live version,
   * `theirs` keeps the live version and drops the draft.
   */
  drafts: Array<{ path: string; version: string | null; resolve?: "mine" | "theirs" }>;
  actor: RevisionActor;
  /**
   * The index rows the published drafts produce, validated by the caller
   * against the schema. Applied in the same transaction, so the live site
   * never shows a revision that is not the published one. A caller whose
   * check depends on the other live documents, as a reference check does,
   * passes a function instead. It is given those documents and the drafts
   * going live, read once the content lock is held, so it sees every publish
   * that landed first and exactly the bytes being published. A throw from it
   * publishes nothing.
   */
  index: PublishedIndex | ((live: LiveDocument[], publishing: HeadState[]) => PublishedIndex);
  message?: string;
}

export interface PublishedIndex {
  upserts: ContentInput[];
  removals: Array<{ collection: string; slug: string }>;
}

export type PublishDraftsResult =
  | { ok: true; changes: ChangeSet; published: string[] }
  /** `conflicts`: paths whose live version changed after the draft began. */
  | { ok: false; stale: string[]; conflicts?: string[] };

/**
 * Publish drafts: each becomes the live revision, and the index changes with
 * it. Refused, with nothing written, when any draft changed after the caller
 * read and validated it, or when a live version changed after its draft
 * began and the caller did not say which one to keep.
 */
export async function publishDrafts(
  db: Database,
  input: PublishDraftsInput,
): Promise<PublishDraftsResult> {
  return db.transaction(async (tx) => {
    await lockContent(tx, input.branchId);
    const stale: string[] = [];
    const moving: Array<HeadState & { draft: RevisionRef }> = [];
    const dropping: string[] = [];
    const resolved = new Set<string>();
    const heads = await lockHeads(
      tx,
      input.branchId,
      input.drafts.map((wanted) => wanted.path),
    );
    for (const wanted of input.drafts) {
      const head = headOf(heads, wanted.path);
      if (!head.draft || head.draft.version !== wanted.version) {
        stale.push(wanted.path);
        await dropHeadIfEmpty(tx, input.branchId, wanted.path);
        continue;
      }
      if (wanted.resolve) resolved.add(wanted.path);
      if (wanted.resolve === "theirs") dropping.push(wanted.path);
      else moving.push({ ...head, draft: head.draft });
    }
    // Checked for every path before anything moves, so a refusal publishes
    // none of them: a set of documents goes live together or not at all.
    if (stale.length > 0) return { ok: false, stale } as const;
    const conflicts = [...(await conflictingPaths(tx, moving))].filter(
      (path) => !resolved.has(path),
    );
    if (conflicts.length > 0) return { ok: false, stale: [], conflicts } as const;
    const index =
      typeof input.index === "function"
        ? input.index(await liveDocuments(tx, input.branchId), moving)
        : input.index;

    await dropDrafts(tx, input.branchId, dropping);
    for (const move of moving) {
      const draftId = move.draft.id;
      await tx
        .update(contentRevisions)
        .set({
          publishedAt: sql`now()`,
          publishedById: input.actor.id,
          publishedByName: input.actor.name ?? null,
          ...(input.message ? { message: input.message } : {}),
        })
        .where(eq(contentRevisions.id, draftId));
      await tx
        .update(contentHeads)
        .set({ publishedId: draftId, draftId: null, updatedAt: sql`now()` })
        .where(and(eq(contentHeads.branchId, input.branchId), eq(contentHeads.path, move.path)));
    }

    const published = moving.map((move) => move.path);
    const changes = await projectDocumentsIn(
      tx,
      { ...index, paths: published },
      { branchId: input.branchId, gitSha: null },
    );
    if (published.length === 0) return { ok: true, changes, published } as const;
    await answerReviews(tx, input.branchId, published, input.actor);
    return { ok: true, changes, published } as const;
  });
}

/**
 * Mark the reviews these paths were part of as published, once nothing in
 * them has a draft left. By whichever route it went live: approved from the
 * inbox, published directly, or pushed from files.
 */
async function answerReviews(
  tx: Tx,
  branchId: string,
  paths: string[],
  actor: RevisionActor,
): Promise<void> {
  if (paths.length === 0) return;
  await tx
    .update(contentReviews)
    .set({ status: "published", decidedById: actor.id, decidedAt: sql`now()` })
    .where(
      and(
        eq(contentReviews.branchId, branchId),
        eq(contentReviews.status, "open"),
        sql`${contentReviews.paths} ?| ${textArray(paths)}`,
        sql`not exists (
          select 1 from ${contentHeads}
          where ${contentHeads.branchId} = ${contentReviews.branchId}
            and ${contentHeads.draftId} is not null
            and ${contentReviews.paths} ? ${contentHeads.path}
        )`,
      ),
    );
}

/**
 * Take paths whose draft was dropped or undone out of open review requests,
 * and close a request with nothing left. It was withdrawn, not published:
 * left open, the next publish of that path, by anyone, would mark it so.
 */
async function withdrawFromReviews(tx: Tx, branchId: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const withdrawn = textArray(paths);
  await tx
    .update(contentReviews)
    .set({ paths: sql`${contentReviews.paths} - ${withdrawn}` })
    .where(
      and(
        eq(contentReviews.branchId, branchId),
        eq(contentReviews.status, "open"),
        sql`${contentReviews.paths} ?| ${withdrawn}`,
      ),
    );
  await tx
    .update(contentReviews)
    .set({ status: "closed", decidedAt: sql`now()` })
    .where(
      and(
        eq(contentReviews.branchId, branchId),
        eq(contentReviews.status, "open"),
        sql`jsonb_array_length(${contentReviews.paths}) = 0`,
      ),
    );
}

function textArray(values: string[]) {
  return sql`array[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::text[]`;
}

/** Drop the drafts of paths whose heads the caller has locked. */
async function dropDrafts(tx: Tx, branchId: string, paths: string[]): Promise<void> {
  for (const path of paths) {
    await tx
      .update(contentHeads)
      .set({ draftId: null, updatedAt: sql`now()` })
      .where(and(eq(contentHeads.branchId, branchId), eq(contentHeads.path, path)));
    await dropHeadIfEmpty(tx, branchId, path);
  }
  await withdrawFromReviews(tx, branchId, paths);
}

export type DiscardDraftsResult = { ok: true } | { ok: false; stale: string[] };

/**
 * Throw drafts away; the live revisions stand. A never-published entry
 * disappears.
 *
 * `expected` is the draft version the person saw, by path (null for a
 * deletion). Drafts are shared, so one that someone has saved since is stale,
 * and nothing is discarded. A path with no draft left has nothing to lose.
 */
export async function discardDrafts(
  db: Database,
  input: { branchId: string; paths: string[]; expected?: Record<string, string | null> },
): Promise<DiscardDraftsResult> {
  if (input.paths.length === 0) return { ok: true };
  return db.transaction(async (tx) => {
    const heads = await lockHeads(tx, input.branchId, input.paths);
    const stale = [...heads.values()].filter(
      ({ path, draft: current }) =>
        current &&
        input.expected &&
        Object.hasOwn(input.expected, path) &&
        current.version !== (input.expected[path] ?? null),
    );
    if (stale.length > 0) {
      for (const path of heads.keys()) await dropHeadIfEmpty(tx, input.branchId, path);
      return { ok: false, stale: stale.map((head) => head.path) } as const;
    }
    await dropDrafts(tx, input.branchId, [...heads.keys()]);
    return { ok: true } as const;
  });
}

export interface DraftHead extends HeadState {
  /** The live version changed after this draft began: publishing it needs a decision. */
  conflict: boolean;
}

/** Paths with a draft, with what publishing each would do. */
export async function draftHeads(db: Reader, branchId: string): Promise<DraftHead[]> {
  const rows = await headSelect(db)
    .where(and(eq(contentHeads.branchId, branchId), isNotNull(contentHeads.draftId)))
    .orderBy(asc(contentHeads.path));
  const heads = rows.map(toHead);
  const conflicts = await conflictingPaths(db, heads);
  return heads.map((head) => ({ ...head, conflict: conflicts.has(head.path) }));
}

/* ---- review requests --------------------------------------------------- */

export interface ContentReview {
  id: string;
  paths: string[];
  title: string;
  requestedById: string;
  requestedByName: string | null;
  createdAt: Date;
}

export type CreateReviewResult =
  | { ok: true; review: ContentReview | null }
  | { ok: false; stale: string[] };

/**
 * File a review for the paths that still have a draft, or `review: null`
 * when none does: someone else published or discarded them first. The heads
 * are locked while it checks, so the review never names a path whose draft
 * is gone by the time it is written.
 *
 * `expected` is the draft version the person reviewed, by path, as for
 * `publishDrafts`: a path whose draft is not that version is stale, and
 * nothing is filed. A null version is a reviewed deletion.
 */
export async function createReview(
  db: Database,
  input: {
    branchId: string;
    paths: string[];
    title: string;
    actor: RevisionActor;
    expected?: Record<string, string | null>;
  },
): Promise<CreateReviewResult> {
  return db.transaction(async (tx) => {
    const drafted: string[] = [];
    const stale: string[] = [];
    const heads = await lockHeads(tx, input.branchId, input.paths);
    for (const path of heads.keys()) {
      const head = headOf(heads, path);
      const reviewed = input.expected && Object.hasOwn(input.expected, path);
      if (reviewed && (head.draft?.version ?? null) !== (input.expected?.[path] ?? null)) {
        stale.push(path);
      } else if (head.draft) drafted.push(path);
      if (!head.draft) await dropHeadIfEmpty(tx, input.branchId, path);
    }
    if (stale.length > 0) return { ok: false, stale } as const;
    if (drafted.length === 0) return { ok: true, review: null } as const;
    const [row] = await tx
      .insert(contentReviews)
      .values({
        branchId: input.branchId,
        paths: drafted,
        title: input.title,
        requestedById: input.actor.id,
        requestedByName: input.actor.name ?? null,
      })
      .returning();
    return { ok: true, review: row ? toReview(row) : null } as const;
  });
}

export async function openReviews(db: Reader, branchId: string): Promise<ContentReview[]> {
  const rows = await db
    .select()
    .from(contentReviews)
    .where(and(eq(contentReviews.branchId, branchId), eq(contentReviews.status, "open")))
    .orderBy(asc(contentReviews.createdAt));
  return rows.map(toReview);
}

function toReview(row: typeof contentReviews.$inferSelect): ContentReview {
  return {
    id: row.id,
    paths: row.paths,
    title: row.title,
    requestedById: row.requestedById,
    requestedByName: row.requestedByName,
    createdAt: row.createdAt,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export interface ImportFile {
  path: string;
  /** Null makes the live revision a deletion. */
  raw: string | null;
  version: string | null;
  /**
   * The live version the caller's copy was based on (`graft push` reads it
   * from the last pull). When set, a path whose live version moved since is
   * refused and nothing is written. Omitted: a path already published
   * keeps what it has, unless the input says `replace`.
   */
  expected?: string | null;
}

export interface ImportInput {
  branchId: string;
  files: ImportFile[];
  /** Write files with no base version over what is published (`graft push --force`). */
  replace?: boolean;
  actor: RevisionActor;
  message?: string;
  /**
   * Bring the branch's index to its published files in the same transaction.
   * `toRows` gets every published file as it will be, under the content lock,
   * and validates them: a throw imports nothing, so a set of files that would
   * not compile never goes live.
   */
  project?: ProjectOptions & { toRows: (files: CurrentFile[]) => ContentInput[] };
}

export type ImportResult =
  | {
      ok: true;
      /** What the index did, when the caller asked for it with `project`. */
      changes?: ChangeSet;
      /** Paths whose live revision is now the file's bytes (or a deletion). */
      imported: string[];
      /** Paths whose live revision already held exactly these bytes. */
      unchanged: string[];
      /** Paths an import found already published with other bytes, left as they are. */
      kept: string[];
    }
  | {
      ok: false;
      /** Paths published by someone else since the caller's copy was taken. */
      stale: Array<{ path: string; expected: string | null; current: string | null }>;
    };

/**
 * Make files live revisions: how a project switching to the database
 * source loads its files (an import), and what `graft push` lands.
 * An import only brings in paths with nothing published, so it is safe to
 * re-run; a push names the version each file was based on and overwrites
 * only when nobody published since. A path with no file is left alone, and
 * a draft on a path stays on top of the new live revision, so nobody's
 * unpublished work is lost. The caller validates the files, and either
 * recompiles the index afterwards or has it done here with `project`.
 */
export async function importPublished(db: Database, input: ImportInput): Promise<ImportResult> {
  return db.transaction(async (tx) => {
    await lockContent(tx, input.branchId);
    const imported: string[] = [];
    const unchanged: string[] = [];
    const kept: string[] = [];
    /** Paths whose draft went live by being pushed. */
    const answered: string[] = [];
    const heads = await lockHeads(
      tx,
      input.branchId,
      input.files.map((file) => file.path),
    );
    const stale: Array<{ path: string; expected: string | null; current: string | null }> = [];
    for (const file of input.files) {
      const current = publishedVersion(headOf(heads, file.path));
      if (file.expected !== undefined && file.expected !== current && file.version !== current) {
        stale.push({ path: file.path, expected: file.expected, current });
      }
    }
    // Checked for every file before any is written, as a publish is.
    if (stale.length > 0) {
      for (const file of input.files) await dropHeadIfEmpty(tx, input.branchId, file.path);
      return { ok: false, stale } as const;
    }
    for (const file of input.files) {
      const head = headOf(heads, file.path);
      if (publishedVersion(head) === file.version) {
        unchanged.push(file.path);
        await dropHeadIfEmpty(tx, input.branchId, file.path);
        continue;
      }
      // An import (no base version) never overwrites what is published.
      if (file.expected === undefined && !input.replace && head.published) {
        kept.push(file.path);
        continue;
      }
      const [row] = await tx
        .insert(contentRevisions)
        .values({
          branchId: input.branchId,
          path: file.path,
          raw: file.raw,
          version: file.version,
          parentId: head.published?.id ?? null,
          actorKind: input.actor.kind ?? "human",
          actorId: input.actor.id,
          actorName: input.actor.name ?? null,
          actorEmail: input.actor.email ?? null,
          message: input.message ?? null,
          publishedAt: sql`now()`,
          publishedById: input.actor.id,
          publishedByName: input.actor.name ?? null,
        })
        .returning({ id: contentRevisions.id });
      // A draft identical to the bytes now live has nothing left to publish.
      const clearDraft = head.draft !== null && head.draft.version === file.version;
      if (clearDraft) answered.push(file.path);
      await tx
        .update(contentHeads)
        .set({
          publishedId: row?.id ?? null,
          ...(clearDraft ? { draftId: null } : {}),
          updatedAt: sql`now()`,
        })
        .where(and(eq(contentHeads.branchId, input.branchId), eq(contentHeads.path, file.path)));
      imported.push(file.path);
    }
    await answerReviews(tx, input.branchId, answered, input.actor);
    if (!input.project) return { ok: true, imported, unchanged, kept } as const;
    const { toRows, ...options } = input.project;
    const changes = await projectRows(tx, toRows(await publishedFiles(tx, input.branchId)), {
      ...options,
      branchId: input.branchId,
    });
    return { ok: true, imported, unchanged, kept, changes } as const;
  });
}

/** One publish, for telling a developer what changed since they last looked. */
export interface PublishedChange {
  /** The revision, so a caller polling by time can tell one it has seen. */
  id: string;
  path: string;
  /** Null: the publish deleted the document. */
  version: string | null;
  publishedAt: Date;
  publishedBy: string | null;
  message: string | null;
}

/**
 * Revisions published at or after `since`, oldest first: what `graft dev`
 * announces. At or after, because a JavaScript Date holds milliseconds and
 * Postgres microseconds: a poller passes the last time it saw and drops the
 * ids it already announced.
 */
export async function publishedSince(
  db: Reader,
  branchId: string,
  since: Date,
): Promise<PublishedChange[]> {
  const rows = await db
    .select({
      id: contentRevisions.id,
      path: contentRevisions.path,
      version: contentRevisions.version,
      publishedAt: contentRevisions.publishedAt,
      publishedBy: contentRevisions.publishedByName,
      publishedById: contentRevisions.publishedById,
      message: contentRevisions.message,
    })
    .from(contentRevisions)
    .where(and(eq(contentRevisions.branchId, branchId), gte(contentRevisions.publishedAt, since)))
    .orderBy(asc(contentRevisions.publishedAt));
  return rows.map((row) => ({
    id: row.id,
    path: row.path,
    version: row.version,
    publishedAt: row.publishedAt as Date,
    publishedBy: row.publishedBy ?? row.publishedById,
    message: row.message,
  }));
}

/** A revision that went live, for a document's history or the activity feed. */
export interface PublishedRevision {
  id: string;
  path: string;
  /** Null: the publish deleted the document. */
  version: string | null;
  publishedAt: Date;
  /** Who wrote it, which is not always who published it. */
  actorName: string;
  actorKind: "human" | "agent";
  publishedBy: string | null;
  message: string | null;
}

const publishedColumns = {
  id: contentRevisions.id,
  path: contentRevisions.path,
  version: contentRevisions.version,
  publishedAt: contentRevisions.publishedAt,
  actorId: contentRevisions.actorId,
  actorName: contentRevisions.actorName,
  actorKind: contentRevisions.actorKind,
  publishedById: contentRevisions.publishedById,
  publishedByName: contentRevisions.publishedByName,
  message: contentRevisions.message,
};

function toPublishedRevision(row: {
  id: string;
  path: string;
  version: string | null;
  publishedAt: Date | null;
  actorId: string;
  actorName: string | null;
  actorKind: string;
  publishedById: string | null;
  publishedByName: string | null;
  message: string | null;
}): PublishedRevision {
  return {
    id: row.id,
    path: row.path,
    version: row.version,
    publishedAt: row.publishedAt as Date,
    actorName: row.actorName ?? row.actorId,
    actorKind: row.actorKind === "agent" ? "agent" : "human",
    publishedBy: row.publishedByName ?? row.publishedById,
    message: row.message,
  };
}

/** What went live for one path, newest first. */
export async function publishedHistory(
  db: Reader,
  branchId: string,
  path: string,
  limit = 50,
): Promise<PublishedRevision[]> {
  const rows = await db
    .select(publishedColumns)
    .from(contentRevisions)
    .where(
      and(
        eq(contentRevisions.branchId, branchId),
        eq(contentRevisions.path, path),
        isNotNull(contentRevisions.publishedAt),
      ),
    )
    .orderBy(desc(contentRevisions.publishedAt), desc(contentRevisions.createdAt))
    .limit(limit);
  return rows.map(toPublishedRevision);
}

/** What went live across the branch, newest first. */
export async function recentlyPublished(
  db: Reader,
  branchId: string,
  limit = 50,
): Promise<PublishedRevision[]> {
  const rows = await db
    .select(publishedColumns)
    .from(contentRevisions)
    .where(and(eq(contentRevisions.branchId, branchId), isNotNull(contentRevisions.publishedAt)))
    .orderBy(desc(contentRevisions.publishedAt), asc(contentRevisions.path))
    .limit(limit);
  return rows.map(toPublishedRevision);
}

/**
 * The bytes of one published revision of a path. Undefined when the path
 * has no such published revision (a draft's id is not one), `raw: null`
 * when that revision deleted the document.
 */
export async function readPublishedRevision(
  db: Reader,
  branchId: string,
  path: string,
  id: string,
): Promise<{ raw: string | null; version: string | null } | undefined> {
  // Not a revision id at all: nothing to look up, rather than a cast error.
  if (!/^[0-9a-f-]{36}$/i.test(id)) return undefined;
  const [row] = await db
    .select({ raw: contentRevisions.raw, version: contentRevisions.version })
    .from(contentRevisions)
    .where(
      and(
        eq(contentRevisions.id, id),
        eq(contentRevisions.branchId, branchId),
        eq(contentRevisions.path, path),
        isNotNull(contentRevisions.publishedAt),
      ),
    );
  return row;
}

/** Every path's live version, deletions included as null: what a mirror compares against. */
export async function liveVersions(
  db: Reader,
  branchId: string,
): Promise<Map<string, string | null>> {
  const rows = await db
    .select({ path: contentHeads.path, version: published.version })
    .from(contentHeads)
    .innerJoin(published, eq(published.id, contentHeads.publishedId))
    .where(eq(contentHeads.branchId, branchId));
  return new Map(rows.map((row) => [row.path, row.version]));
}

/* ---- mirroring to git -------------------------------------------------- */

/** The version the mirror last committed for each path. */
export async function mirroredVersions(
  db: Reader,
  branchId: string,
): Promise<Map<string, string | null>> {
  const rows = await db
    .select({ path: contentMirror.path, version: contentMirror.version })
    .from(contentMirror)
    .where(eq(contentMirror.branchId, branchId));
  return new Map(rows.map((row) => [row.path, row.version]));
}

/** Record what a mirror run committed. */
export async function recordMirrored(
  db: Reader,
  branchId: string,
  entries: Array<{ path: string; version: string | null }>,
  commitSha: string | null,
): Promise<void> {
  if (entries.length === 0) return;
  await db
    .insert(contentMirror)
    .values(entries.map((entry) => ({ branchId, ...entry, commitSha })))
    .onConflictDoUpdate({
      target: [contentMirror.branchId, contentMirror.path],
      set: {
        version: sql`excluded.version`,
        commitSha: sql`excluded.commit_sha`,
        mirroredAt: sql`now()`,
      },
    });
}

/**
 * Run `fn` while holding this branch's mirror lock, or return `undefined`
 * straight away when another process holds it. Two servers mirroring the
 * same publishes at once would race to commit them twice.
 */
export async function withMirrorLock<T>(
  db: Database,
  branchId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T | undefined> {
  return db.transaction(async (tx) => {
    const [row] = await tx.execute<{ locked: boolean }>(
      sql`select pg_try_advisory_xact_lock(hashtext(${`graft-mirror:${branchId}`})) as locked`,
    );
    if (!row?.locked) return undefined;
    return fn(tx);
  });
}
