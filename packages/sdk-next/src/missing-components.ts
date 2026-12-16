/**
 * A component an MDX body names but the site has no entry for.
 *
 * MDX throws "Expected component `Callout` to be defined" for one. Every
 * other Graft adapter renders its content without the wrapper instead, so a
 * page keeps working while the site has not added that component yet, or
 * after it removes one. `remarkExportComponentNames` lists the names a body
 * uses in the compiled module; this gives each name the site did not pass a
 * component that renders only its children.
 *
 * No server code here: `@usegraft/sdk-next/mdx` imports it in the browser.
 */
import type { MDXComponents } from "mdx/types";
import type { ReactNode } from "react";

function ContentOnly({ children }: { children?: ReactNode }): ReactNode {
  return children ?? null;
}

/** The site's components, plus content-only stand-ins for the names it lacks. */
export function withStandIns(components: MDXComponents | undefined, names: unknown): MDXComponents {
  const given = components ?? {};
  const missing = Array.isArray(names)
    ? names.filter((name): name is string => typeof name === "string" && !(name in given))
    : [];
  // No prototype: the compiled body reads names straight off this object.
  return Object.assign(
    Object.create(null),
    Object.fromEntries(missing.map((name) => [name, ContentOnly])),
    given,
  );
}
