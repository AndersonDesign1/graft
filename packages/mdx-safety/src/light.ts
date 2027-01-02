/**
 * `@usegraft/mdx-safety/light`: the questions about a scan that need no
 * parser. Loading remark and the packages under it takes longer than the rest
 * of a `graft check` on a small site, and most runs never scan: every body is
 * cached, or holds nothing MDX could run.
 *
 * Everything here is also exported from the root entry.
 */
export {
  mdxScanPackages,
  mdxScanVersion,
  readScanVersion,
  scanVersionHolds,
  scanVersionOf,
  type ScanVersion,
} from "./scan-version";

/**
 * Whether a body has nothing MDX syntax starts with, so a scan of it can only
 * come back empty: `{` opens an expression, `<` an element, and `import` or
 * `export` in a line's first column a module statement. Every executable
 * construct, and every way the parser can refuse a body, begins with one.
 *
 * It asks about the whole body, code blocks included, so it says no more often
 * than it has to and never yes by mistake.
 */
export function isPlainMarkdown(body: string): boolean {
  return !/[{<]|(?:^|[\r\n])\uFEFF?(?:import|export)/.test(body);
}
