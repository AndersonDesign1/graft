/**
 * A component an MDX body names but the site has no entry for.
 *
 * MDX throws "Expected component `Callout` to be defined" for one. Every
 * other Graft adapter renders its content without the wrapper instead, so a
 * page keeps working while the site has not added that component yet, or
 * after it removes one. The compiler side records each name the body uses as
 * a component, exported as COMPONENT_NAMES; the render side gives each name
 * the site did not pass a component that renders only its children.
 *
 * No server code here: `@usegraft/sdk-next/mdx` imports it in the browser.
 */
import type { MDXComponents } from "mdx/types";
import type { ReactNode } from "react";

/** The export a compiled body carries its component names in. */
export const COMPONENT_NAMES = "graftComponentNames";

function ContentOnly({ children }: { children?: ReactNode }): ReactNode {
  return children ?? null;
}

/** The site's components, plus content-only stand-ins for the names it lacks. */
export function withStandIns(components: MDXComponents | undefined, names: unknown): MDXComponents {
  const merged: MDXComponents = { ...components };
  if (!Array.isArray(names)) return merged;
  for (const name of names) {
    if (typeof name === "string" && !(name in merged)) merged[name] = ContentOnly;
  }
  return merged;
}
