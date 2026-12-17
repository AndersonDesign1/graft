/**
 * `prepareMdx`, auto-imported into `server/`. Re-exported from this module
 * rather than registered from `@usegraft/sdk-vue/server` directly, so it
 * resolves where the app's package manager put the module's own dependencies.
 *
 * `trust` defaults to the project's `mdxTrust` from graft.config.ts, the same
 * value `graft compile` checks bodies with. A `trust` on the call wins.
 */
import type { MdxTree, PrepareMdxOptions } from "@usegraft/sdk-vue/server";
import * as graftConfig from "#graft/config";
import { prepareMdxWithTrust } from "./mdx-trust";

/** Read off this alias, so a project that leaves `mdxTrust` out gets `undefined` without a bundler warning. */
const optionalConfig: { readonly collections?: unknown; readonly mdxTrust?: unknown } = graftConfig;

export type {
  MdxNode,
  MdxPropValue,
  MdxTree,
  MdxTrust,
  PrepareMdxOptions,
} from "@usegraft/sdk-vue/server";

export function prepareMdx(source: string, options?: PrepareMdxOptions): MdxTree {
  return prepareMdxWithTrust(optionalConfig.mdxTrust, source, options);
}
