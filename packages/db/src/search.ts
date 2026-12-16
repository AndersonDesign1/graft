/**
 * Postgres full-text search over the two indexes Graft owns: content_index
 * (authored content, derived from git) and data_records (operational data).
 *
 * Queries go through `websearch_to_tsquery` — plain words, quoted phrases,
 * `or`, and `-exclusions`, and it never throws on malformed input — so agents
 * can pass user-shaped strings straight through. The tsquery config must match
 * the 'english' config baked into the generated `search` columns (schema.ts);
 * change one and you must change both (and regenerate the columns).
 *
 * A query that reduces to nothing (only stopwords, e.g. "the") matches no rows
 * and returns [] — that is Postgres semantics, not an error.
 */
import { MAX_RECORD_LIMIT, type ContentSearchHit } from "@usegraft/contracts";
import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { overlaySubquery } from "./branch";
import { assertSearchQuery } from "./search-query";
import type { Database } from "./client";
import { contentIndex, dataRecords, type ContentRow, type DataRecordRow } from "./schema";

/** Text-search config; must equal the config in schema.ts's generated columns. */
const SEARCH_CONFIG = "english";

/** ts_headline options: short fragments with <b>…</b> around the matched terms. */
const HEADLINE_OPTIONS = "MaxWords=20, MinWords=8, ShortWord=3, MaxFragments=2";

const DEFAULT_LIMIT = 20;

/**
 * A caller-supplied hit cap, made safe: positive, integral and at most
 * {@link MAX_RECORD_LIMIT}. Nonsense falls back to the default.
 */
function searchLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(Math.max(1, Math.floor(limit)), MAX_RECORD_LIMIT);
}

export { assertSearchQuery } from "./search-query";

function toTsQuery(query: string): SQL {
  assertSearchQuery(query);
  return sql`websearch_to_tsquery(${SEARCH_CONFIG}, ${query})`;
}

export interface SearchContentOptions {
  /** Websearch-syntax query: words, "quoted phrases", `or`, -exclusions. */
  query: string;
  /** Branch chain to search across, leaf-first (from resolveBranchScope). Defaults to ["main"]. */
  chain?: string[];
  /** Restrict to these collections; defaults to all collections in the index. */
  collections?: string[];
  /** Max hits, best-ranked first. Defaults to 20. */
  limit?: number;
}

// Published from @usegraft/contracts; re-exported here for existing callers.
// The doc comments there are implementation-neutral — the ranking this reader
// applies is slug (A) > frontmatter (B) > body (C), via ts_rank, and the
// snippet comes from ts_headline.
export type { ContentSearchHit } from "@usegraft/contracts";

export async function searchContent(
  db: Database,
  options: SearchContentOptions,
): Promise<ContentSearchHit[]> {
  const tsQuery = toTsQuery(options.query);
  const chain = options.chain ?? ["main"];

  // Fast path: single-branch search hits the GIN index directly (WHERE search @@ q).
  if (chain.length === 1) {
    const filters = [
      eq(contentIndex.branchId, chain[0]),
      eq(contentIndex.deleted, false),
      sql`${contentIndex.search} @@ ${tsQuery}`,
    ];
    if (options.collections !== undefined) {
      filters.push(inArray(contentIndex.collection, options.collections));
    }
    return db
      .select({
        row: contentIndex,
        rank: sql<number>`ts_rank(${contentIndex.search}, ${tsQuery})`,
        snippet: sql<string>`ts_headline(${SEARCH_CONFIG}, ${contentIndex.body}, ${tsQuery}, ${HEADLINE_OPTIONS})`,
      })
      .from(contentIndex)
      .where(and(...filters))
      .orderBy(desc(sql`ts_rank(${contentIndex.search}, ${tsQuery})`), asc(contentIndex.slug))
      .limit(searchLimit(options.limit));
  }

  // Overlay path: search the branch-winning row per (collection, slug) — the same
  // rows `readContent` would return — so a preview searches its effective content,
  // not stale ancestor copies of docs it has overridden or tombstoned.
  const overlay = overlaySubquery(db, chain, { collections: options.collections });
  const rows = await db
    .select({
      branchId: overlay.branchId,
      collection: overlay.collection,
      slug: overlay.slug,
      data: overlay.data,
      body: overlay.body,
      contentHash: overlay.contentHash,
      sourcePath: overlay.sourcePath,
      deleted: overlay.deleted,
      updatedAt: overlay.updatedAt,
      search: overlay.search,
      rank: sql<number>`ts_rank(${overlay.search}, ${tsQuery})`,
      snippet: sql<string>`ts_headline(${SEARCH_CONFIG}, ${overlay.body}, ${tsQuery}, ${HEADLINE_OPTIONS})`,
    })
    .from(overlay)
    .where(and(eq(overlay.deleted, false), sql`${overlay.search} @@ ${tsQuery}`))
    .orderBy(desc(sql`ts_rank(${overlay.search}, ${tsQuery})`), asc(overlay.slug))
    .limit(searchLimit(options.limit));

  return rows.map(({ rank, snippet, ...row }) => ({ row: row as ContentRow, rank, snippet }));
}

export interface SearchDataOptions {
  /** Websearch-syntax query: words, "quoted phrases", `or`, -exclusions. */
  query: string;
  /** Records are always searched per collection (mirrors listRecords). */
  collection: string;
  branchId?: string;
  /** Max hits, best-ranked first. Defaults to 20. */
  limit?: number;
}

export interface DataSearchHit {
  row: DataRecordRow;
  rank: number;
}

export async function searchData(
  db: Database,
  options: SearchDataOptions,
): Promise<DataSearchHit[]> {
  const tsQuery = toTsQuery(options.query);

  return db
    .select({
      row: dataRecords,
      rank: sql<number>`ts_rank(${dataRecords.search}, ${tsQuery})`,
    })
    .from(dataRecords)
    .where(
      and(
        eq(dataRecords.branchId, options.branchId ?? "main"),
        eq(dataRecords.collection, options.collection),
        sql`${dataRecords.search} @@ ${tsQuery}`,
      ),
    )
    .orderBy(desc(sql`ts_rank(${dataRecords.search}, ${tsQuery})`), desc(dataRecords.createdAt))
    .limit(searchLimit(options.limit));
}
