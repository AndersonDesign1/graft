/**
 * @usegraft/sdk-next
 * Next.js (RSC) adapter: createGraft → request-deduped (or Data-Cached), fully
 * typed content reads for Server Components, revalidateContent (cache-tag write
 * side), MdxBody (authored bodies + block components, rendered from a tree unless trust is "full") for the
 * App Router, and prepareMdx for the Pages Router.
 */
export * from "./graft";
export * from "./mdx";
// The Pages Router: `prepareMdx` turns a body into a tree in getStaticProps,
// and MdxContent (from `@usegraft/sdk-next/mdx`) renders it.
export {
  prepareMdx,
  type MdxNode,
  type MdxPropValue,
  type MdxTree,
  type PrepareMdxOptions,
} from "@usegraft/core/mdx/prepare";
// Re-export the core read + cache-tag surface so apps import one package.
export {
  createClient,
  toDocument,
  collectionTag,
  documentTag,
  tagsFor,
  tagsForChanges,
  TAG_NAMESPACE,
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
