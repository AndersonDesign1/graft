/**
 * Next.js adapter over @usegraft/core/client, for the App Router and the Pages
 * Router, on Next.js 15 and 16. Next.js 14 is not supported, but the two
 * things it needs are kept (the React 18 fallback below and withGraft's
 * experimental externals key), so the Next.js guide can show how to run it.
 *
 * `createGraft` wraps the read client with React.cache so repeated reads of the
 * same document within one server render are deduped. Server-only by nature (it
 * holds a database handle): import it from Server Components, route handlers,
 * getStaticProps or getServerSideProps, never client components.
 *
 * Caching + invalidation (Phase 4) is the cache-tag contract, not a wrapper:
 * Next 16's `'use cache'` is a compile-time directive an app authors, so this
 * package can't generate it. Instead it ships the tag helpers (re-exported from
 * core/client — `tagsFor`, `documentTag`, `collectionTag`) that an app drops into
 * `cacheTag(...)` inside its own `'use cache'` functions (Next 16), or into
 * `unstable_cache(fn, keys, { tags })` (Next 15), plus the write side:
 * `revalidateContent` / `updateContent`, which turn a compile's `ChangeSet`
 * into the exact `revalidateTag` / `updateTag` calls that refresh only the
 * changed pages. See the example app's llms.txt for the composition.
 *
 * Supports Next 15 and 16. `next/cache` differs between them, so it is
 * read through a namespace and feature-detected at call time: a named import
 * of `updateTag` (Next 16 only) is an import of a missing export before 16.
 */
import { GraftError } from "@usegraft/core/contracts";
// With the extension: the Pages Router on Next.js 14 loads this package with
// Node's own ESM loader, and next has no exports map to resolve "next/cache".
import * as nextCache from "next/cache.js";
import type { ReactElement } from "react";
import * as React from "react";
import {
  prepareMdx as prepareMdxTree,
  type MdxTree,
  type MdxTrust,
  type PrepareMdxOptions,
} from "@usegraft/core/mdx/prepare";
import { createDbClient, type DbClientOptions } from "@usegraft/core/client/db";
import {
  createClient,
  tagsForChanges,
  type AnyCollection,
  type ChangeSet,
  type ClientOptions,
  type Document,
  type GraftClient,
  type ListOptions,
  type ReadOptions,
  type SearchHit,
  type SearchOptions,
} from "@usegraft/core/client";
import { MdxBody, type MdxBodyProps } from "./mdx";

export interface Graft<TCollections extends Record<string, AnyCollection>> {
  /**
   * One document by slug, or `null` when there is none. Request-deduped: the
   * same collection, slug and branch read twice in one server render reads
   * the index once.
   */
  getDocument<K extends keyof TCollections & string>(
    collection: K,
    slug: string,
    options?: ReadOptions,
  ): Promise<Document<TCollections[K]> | null>;
  /** @deprecated Use getDocument; getContent is removed in 1.0. */
  getContent<K extends keyof TCollections & string>(
    collection: K,
    slug: string,
    options?: ReadOptions,
  ): Promise<Document<TCollections[K]> | null>;
  /** Request-deduped listDocuments. */
  listContent<K extends keyof TCollections & string>(
    collection: K,
    options?: ListOptions,
  ): Promise<Document<TCollections[K]>[]>;
  /** Request-deduped searchDocuments (full-text, best-ranked first). */
  searchContent<K extends keyof TCollections & string>(
    collection: K,
    query: string,
    options?: SearchOptions,
  ): Promise<SearchHit<TCollections[K]>[]>;
  /** The underlying `@usegraft/core/client`, for anything the helpers don't cover. */
  client: GraftClient<TCollections>;
  /**
   * Turn an MDX body into the tree `MdxContent` renders. Uses this instance's
   * `mdxTrust` unless the call passes its own `trust`.
   */
  prepareMdx(source: string, options?: PrepareMdxOptions): MdxTree;
  /**
   * `MdxBody` with `trust` defaulting to this instance's `mdxTrust`, so the
   * component evaluates a body under the same rule `graft compile` checked it with.
   */
  MdxBody(props: MdxBodyProps): Promise<ReactElement | null>;
}

/**
 * Either an index this adapter reads through, or a Postgres handle it builds
 * the reader for. Two shapes rather than one optional field so that neither can
 * be omitted: `createClient` no longer accepts `db`, because taking it there
 * meant every consumer of `@usegraft/core/client` — the browser client included —
 * carried a Postgres driver in its dependency graph.
 */
export type GraftOptions<TCollections extends Record<string, AnyCollection>> = (
  | ClientOptions<TCollections>
  | DbClientOptions<TCollections>
) & {
  /**
   * The project's `mdxTrust` from graft.config.ts. The default trust for
   * `prepareMdx` on the returned instance. Defaults to `"restricted"`.
   */
  mdxTrust?: MdxTrust;
};

type Memo = <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R;

/**
 * React.cache, where there is one. React 19 has it; React 18, which the
 * Pages Router can run on, does not. Without it each read goes to the index, which is
 * what the Pages Router's data functions expect: they run once per page.
 */
const react: { cache?: Memo } = React;
const memo: Memo = react.cache ?? ((fn) => fn);

export function createGraft<TCollections extends Record<string, AnyCollection>>(
  options: GraftOptions<TCollections>,
): Graft<TCollections> {
  const client = "db" in options ? createDbClient(options) : createClient(options);

  // React.cache keys by argument identity, so the cached core takes only
  // primitives; the generic wrappers restore the per-collection return types.
  const cachedGet = memo((collection: string, slug: string, branch: string | undefined) =>
    client.getDocument(
      collection as keyof TCollections & string,
      slug,
      branch === undefined ? undefined : { branch },
    ),
  );
  const cachedList = memo(
    (
      collection: string,
      branch: string | undefined,
      limit: number | undefined,
      offset: number | undefined,
    ) => client.listDocuments(collection as keyof TCollections & string, { branch, limit, offset }),
  );
  const cachedSearch = memo(
    (collection: string, query: string, branch: string | undefined, limit: number | undefined) =>
      client.searchDocuments(collection as keyof TCollections & string, query, { branch, limit }),
  );

  // SAFETY: cachedGet reads `collection`, so the document has that collection's type.
  const getDocument: Graft<TCollections>["getDocument"] = (collection, slug, opts) =>
    cachedGet(collection, slug, opts?.branch) as ReturnType<Graft<TCollections>["getDocument"]>;

  const mdxTrust: MdxTrust = options.mdxTrust ?? "restricted";
  return {
    client,
    MdxBody: (props) => MdxBody({ ...props, trust: props.trust ?? mdxTrust }),
    prepareMdx: (source, opts) =>
      prepareMdxTree(source, { ...opts, trust: opts?.trust ?? mdxTrust }),
    getDocument,
    getContent: getDocument,
    listContent: (collection, opts) =>
      cachedList(collection, opts?.branch, opts?.limit, opts?.offset) as ReturnType<
        Graft<TCollections>["listContent"]
      >,
    searchContent: (collection, query, opts) =>
      cachedSearch(collection, query, opts?.branch, opts?.limit) as ReturnType<
        Graft<TCollections>["searchContent"]
      >,
  };
}

/** How long a background-revalidated tag may keep serving stale before it hard-expires. */
export type RevalidateProfile = string | { expire?: number };

/**
 * The part of `next/cache` this module calls, typed loosely enough that 15
 * and 16 both satisfy it: 15 declares `revalidateTag(tag)`, 16 declares
 * `revalidateTag(tag, profile)` and adds `updateTag`. Reading through a typed
 * value rather than named imports also keeps bundlers from checking `updateTag`
 * as a static export on versions that lack it.
 */
interface NextCacheApi {
  revalidateTag: (tag: string, profile: RevalidateProfile) => void;
  updateTag?: (tag: string) => void;
}

const nextCacheApi: NextCacheApi = nextCache;

/**
 * Background-invalidate the Data Cache for everything a compile changed, on
 * `branch`. Call it from a **route handler** (your own route, called with a
 * compile's change list): the next request triggers a background refresh
 * (stale-while-revalidate). Refreshes only the changed pages — per-doc +
 * per-collection tags — and returns them.
 *
 * `profile` is Next 16's required cache-life argument to `revalidateTag`
 * (a built-in name like `"max"`/`"hours"` or `{ expire }`); defaults to `"max"`.
 * Next 15 takes the tag alone and ignores a second argument, so it is passed
 * on every version. A no-op unless the reads were tagged (`'use cache'` +
 * `cacheTag`, or `unstable_cache` with `tags`), but always safe to call.
 */
export function revalidateContent(
  branch: string,
  changes: ChangeSet,
  profile: RevalidateProfile = "max",
): string[] {
  const tags = tagsForChanges(branch, changes);
  for (const tag of tags) nextCacheApi.revalidateTag(tag, profile);
  return tags;
}

/**
 * Immediately invalidate the Data Cache for a compile's changes, with
 * read-your-own-writes semantics. Call it from a **Server Action** (e.g. an
 * in-app "publish" that compiles then updates): the same request sees fresh
 * content. Returns the tags it hit. Like `revalidateContent`, a no-op unless
 * the reads were cached with `'use cache'` + `cacheTag`.
 *
 * Needs Next 16, the release that added `updateTag`. On 15 it throws before
 * touching any tag, and the error names `revalidateContent` as the fallback.
 */
export function updateContent(branch: string, changes: ChangeSet): string[] {
  const { updateTag } = nextCacheApi;
  if (typeof updateTag !== "function") {
    throw new GraftError({
      code: "FRAMEWORK_VERSION_UNSUPPORTED",
      message: "updateContent needs Next.js 16. This version of next/cache has no updateTag.",
      fix: "Call revalidateContent(branch, changes) instead. It works on Next.js 15 and 16 and refreshes on the next request rather than this one. Or upgrade to Next.js 16.",
      details: { missing: "next/cache updateTag", fallback: "revalidateContent" },
    });
  }
  const tags = tagsForChanges(branch, changes);
  for (const tag of tags) updateTag(tag);
  return tags;
}
