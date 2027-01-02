/**
 * Scanning a tree for executable MDX, with an optional cache of past results.
 *
 * `graft check` and `graft compile` scan every body on every run, and the
 * scan is a full parse with remark-gfm and remark-mdx: about 750 ms of a 2 s
 * check on a 50-page site. Almost every body is the same as last time, so a
 * caller can hand in a cache and skip the parse for a body it has already
 * scanned. The result for a given body depends only on the body and on the
 * parsers, so the cache is keyed on both: `mdxScanVersion()` (scan-version.ts)
 * covers this package and every package the scan runs, down the whole dependency tree.
 *
 * Only local, developer-run commands use a cache. Studio saves and MCP writes
 * scan every time, and `MdxBody` still refuses executable bodies at render.
 */
import { findExecutableMdx, UncheckableMdxError, type ExecutableNode } from "./index";

/** What a scan found: the executable constructs, or that the body could not be read. */
export type MdxScanResult = ExecutableNode[] | { uncheckable: string };

/** Past scan results, by body. An implementation decides where they live. */
export interface MdxScanCache {
  get(body: string): MdxScanResult | undefined;
  set(body: string, result: MdxScanResult): void;
}

/** Scan a body, using and filling the cache when one is given. */
export function scanMdx(body: string, cache?: MdxScanCache): MdxScanResult {
  const cached = cache?.get(body);
  if (cached !== undefined) return cached;
  let result: MdxScanResult;
  try {
    result = findExecutableMdx(body);
  } catch (error) {
    if (!(error instanceof UncheckableMdxError)) throw error;
    result = { uncheckable: error.message };
  }
  cache?.set(body, result);
  return result;
}
