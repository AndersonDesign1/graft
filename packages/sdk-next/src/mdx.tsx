/**
 * MdxBody — render an authored content body with the project's components.
 *
 * Authored `*.mdx` files keep their body as a source string in content_index
 * (git wins; FTS still searches prose). At render time MdxBody turns the body
 * into the project's elements, so registry blocks (`Callout`, `Faq`, …) are
 * real JSX — not react-markdown fakes.
 *
 * Under every trust level but `"full"` the body is parsed into a tree of plain
 * data with `prepareMdx` and rendered by `MdxContent`. Nothing is compiled to
 * code or run. Only `trust: "full"` compiles the body and runs it with
 * `new Function` in this process.
 *
 * MdxBody is an async Server Component, for the App Router. The Pages Router
 * prepares a tree with prepareMdx in getStaticProps and renders it with
 * MdxContent from `@usegraft/sdk-next/mdx`. Pass components from the generated
 * `components/mdx-components.ts` map that `graft add` regenerates.
 */
import { compile, run } from "@mdx-js/mdx";
import { assertSafeMdx, remarkExportComponentNames, type MdxTrust } from "@usegraft/mdx-safety";
import { prepareMdx } from "@usegraft/mdx-safety/prepare";
import { MdxContent, type MdxContentProps } from "@usegraft/sdk-react/mdx";
import type { MDXComponents } from "mdx/types";
import type { ReactElement } from "react";
import * as runtime from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import { COMPONENT_NAMES_EXPORT } from "@usegraft/mdx-safety/tree";
import { withStandIns } from "./missing-components";

export type MdxComponents = MDXComponents;

/**
 * The component map as the compiled body reads it: own entries only, with no
 * prototype. The body destructures names straight off this object, so a plain
 * `{}` would let `<constructor.constructor />` find `Object` and `Function`.
 */
export function ownComponents(components: MdxComponents | undefined): MdxComponents {
  return Object.assign(Object.create(null), components);
}

export type { MdxTrust };

export interface MdxBodyProps {
  /** Raw MDX body (the string stored on the document / content_index row). */
  source: string;
  /** Component map — typically the generated mdx-components export. */
  components?: MdxComponents;
  /**
   * How much of MDX this body is allowed to be. Defaults to `"restricted"`.
   *
   * `"restricted"` refuses `{expr}`, `import`, `export`, spread attributes and
   * scripting elements, then renders the body from a tree of plain data
   * (`prepareMdx` and `MdxContent`). Nothing is compiled to code or run, so
   * content written through the API cannot execute anything on the render host.
   *
   * `"full"` compiles the body and runs it with `new Function` in this
   * process, so `{expr}` and `import` are arbitrary server-side JavaScript.
   * That is fine for content the operator wrote and reviewed in git. Pass it
   * only for bodies you know came from your own repository.
   *
   * `graft compile` applies the same rule to the authored tree, from
   * `mdxTrust` in graft.config.ts. The two have to agree: a project that sets
   * `mdxTrust = "full"` and leaves this at the default indexes bodies that then
   * fail to render.
   */
  trust?: MdxTrust;
}

/** Compile a trusted body to a function body. */
async function compileMdx(source: string, development: boolean): Promise<string> {
  return String(
    await compile(source, {
      outputFormat: "function-body",
      remarkPlugins: [remarkGfm, remarkExportComponentNames],
      development,
    }),
  );
}

/**
 * Render an MDX source string with the given components. Empty source renders
 * nothing (valid for body-less docs).
 *
 * Under `"restricted"` trust (the default) the body is checked, parsed into a
 * tree and rendered without evaluating it. Only `"full"` trust compiles and
 * runs it.
 */
export async function MdxBody({
  source,
  components,
  trust = "restricted",
}: MdxBodyProps): Promise<ReactElement | null> {
  const trimmed = source.trim();
  if (trimmed.length === 0) return null;

  if (trust !== "full") {
    // Checked at render as well as at write, because content can also arrive
    // through a direct database write with the runtime credential — a path no
    // write-side guard sees.
    assertSafeMdx(trimmed);
    // SAFETY: an MDXComponents entry is a component or an HTML tag name, and
    // the renderer passes each to createElement, which takes both.
    const map = components as MdxContentProps["components"];
    return <MdxContent tree={prepareMdx(trimmed, { trust })} components={map} />;
  }

  const compiled = await compileMdx(trimmed, process.env.NODE_ENV !== "production");
  const module = await run(compiled, {
    ...runtime,
    baseUrl: import.meta.url,
  });
  const Content = module.default;

  return (
    <Content components={withStandIns(ownComponents(components), module[COMPONENT_NAMES_EXPORT])} />
  );
}
