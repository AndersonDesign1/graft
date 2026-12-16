/**
 * @usegraft/sdk-vue/server: turn an MDX body into the tree `MdxContent` (from
 * `@usegraft/sdk-vue`) renders.
 *
 * The body is never compiled to code or run. `prepareMdx` parses it into
 * plain JSON that travels from the server to the page, in a server route's
 * response or Nuxt's `useAsyncData` payload. Expressions, imports and
 * scripting are refused under every trust level. Call it where only the
 * server runs: a Nuxt server route, or a Vite SSR server.
 *
 * The same `prepareMdx` serves every framework's MdxContent; it lives in
 * `@usegraft/mdx-safety/prepare`.
 */
export {
  prepareMdx,
  type MdxNode,
  type MdxPropValue,
  type MdxTree,
  type MdxTrust,
  type PrepareMdxOptions,
} from "@usegraft/mdx-safety/prepare";
