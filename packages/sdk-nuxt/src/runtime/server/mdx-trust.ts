/**
 * The optional `mdxTrust` export of graft.config.ts, and `prepareMdx` with it
 * as the default trust. Its own file, with no auth import and no Nuxt alias,
 * so `prepareMdx` can use it in an app that has not installed the optional
 * `@usegraft/core/auth` peer, and it is tested on its own.
 */
import { GraftError } from "@usegraft/core/contracts";
import {
  prepareMdx as prepareMdxTree,
  type MdxTree,
  type PrepareMdxOptions,
} from "@usegraft/sdk-vue/server";

export type MdxTrust = "restricted" | "full";

/** The optional `mdxTrust` export; `"restricted"` when omitted. */
export function mdxTrustFor(value: unknown): MdxTrust {
  if (value === undefined) return "restricted";
  if (value === "restricted" || value === "full") return value;
  throw new GraftError({
    code: "CONFIG_INVALID",
    message: `graft.config.ts exports \`mdxTrust\` as ${JSON.stringify(value)}, which is not "restricted" or "full".`,
    fix: 'Export `mdxTrust = "restricted"` (the default) or `mdxTrust = "full"` (every author has commit access, so code review is the control). Omit the export to keep the default.',
    details: { mdxTrust: value },
  });
}

/**
 * Prepare an MDX body with the project's trust: `configured` is graft.config.ts's
 * `mdxTrust` export. A `trust` on the call wins.
 */
export function prepareMdxWithTrust(
  configured: unknown,
  source: string,
  options?: PrepareMdxOptions,
): MdxTree {
  return prepareMdxTree(source, { ...options, trust: options?.trust ?? mdxTrustFor(configured) });
}
