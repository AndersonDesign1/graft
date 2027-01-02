/**
 * React Router v7 (framework mode) adapter over @usegraft/core/client — the same
 * `getDocument` / `listContent` / `searchContent` surface as
 * @usegraft/sdk-next, so a schema types every read identically across
 * frameworks.
 *
 * No request-level memo here (sdk-next's React.cache has no React Router
 * equivalent): reads go straight to the index from `loader` and `action`,
 * which is the right default — a route makes a handful of reads and its loader
 * runs once per request.
 *
 * Server-only by nature (it holds a database handle). `loader` and `action`
 * run on the server and React Router strips them from the browser bundle, but
 * build the handle in a `.server.ts` module anyway: that turns a stray client
 * import into a build error instead of a database URL in a bundle.
 *
 * Caching: React Router has no tag-based data cache, so the Phase 4 tag
 * contract maps onto HTTP — stamp `tagsFor(...)` into a CDN surrogate-key
 * header (`Cache-Tag` / `Surrogate-Key`) from the route's `headers` export,
 * and purge `tagsForChanges(branch, changeSet)` from your own route, called
 * with a compile's change list. `graft compile --json` prints `{ branch, gitSha, changes }`: pass its
 * `branch` and `changes`, not the whole object.
 */
import {
  prepareMdx as prepareMdxTree,
  type MdxTree,
  type MdxTrust,
  type PrepareMdxOptions,
} from "@usegraft/core/mdx/prepare";
import { createDbClient, type DbClientOptions } from "@usegraft/core/client/db";
import {
  createClient,
  type AnyCollection,
  type ClientOptions,
  type Document,
  type GraftClient,
  type ListOptions,
  type ReadOptions,
  type SearchHit,
  type SearchOptions,
} from "@usegraft/core/client";

export interface Graft<TCollections extends Record<string, AnyCollection>> {
  /**
   * One document by slug, or `null` when there is none. Reads the index on
   * every call: this framework gives no request scope to dedupe in.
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
  /** Typed listDocuments. */
  listContent<K extends keyof TCollections & string>(
    collection: K,
    options?: ListOptions,
  ): Promise<Document<TCollections[K]>[]>;
  /** Typed searchDocuments (full-text, best-ranked first). */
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

export function createGraft<TCollections extends Record<string, AnyCollection>>(
  options: GraftOptions<TCollections>,
): Graft<TCollections> {
  const client = "db" in options ? createDbClient(options) : createClient(options);
  const getDocument: Graft<TCollections>["getDocument"] = (collection, slug, opts) =>
    client.getDocument(collection, slug, opts);
  const mdxTrust: MdxTrust = options.mdxTrust ?? "restricted";
  return {
    client,
    prepareMdx: (source, opts) =>
      prepareMdxTree(source, { ...opts, trust: opts?.trust ?? mdxTrust }),
    getDocument,
    getContent: getDocument,
    listContent: (collection, opts) => client.listDocuments(collection, opts),
    searchContent: (collection, query, opts) => client.searchDocuments(collection, query, opts),
  };
}
