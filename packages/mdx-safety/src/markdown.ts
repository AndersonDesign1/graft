/**
 * Markdown in, MDX out.
 *
 * Most Markdown is already valid MDX, but not all of it: a `{` or a `<` in
 * prose is an expression or a tag to MDX, and an HTML comment is a syntax
 * error. Importers bring in bodies that were written as Markdown, so they need
 * a body that compiles without a person fixing every brace by hand.
 *
 * A body that already parses as MDX and holds nothing executable comes back
 * byte for byte. Only a body that does not is rewritten, so a clean import
 * leaves clean files untouched.
 */
import type { Html, Root } from "mdast";
import { mdxToMarkdown } from "mdast-util-mdx";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { findExecutableMdx, UncheckableMdxError } from "./index";

export interface MarkdownToMdxResult {
  /** The body, safe to compile as MDX unless {@link remainingProblems} says otherwise. */
  mdx: string;
  /** Whether the body had to be rewritten. False means `mdx` is the input unchanged. */
  converted: boolean;
  /** HTML comments removed, since MDX has no syntax for them. */
  removedComments: number;
  /**
   * Why the result still is not compilable MDX, when it is not: raw HTML the
   * Markdown carried that MDX cannot parse. Empty when the body is ready.
   */
  remainingProblems: string[];
}

const HTML_COMMENT_RE = /^<!--[\s\S]*?-->$/;

function problemsIn(source: string): string[] {
  try {
    return findExecutableMdx(source).map(
      (node) => `${node.kind}${node.line === undefined ? "" : ` on line ${node.line}`}`,
    );
  } catch (error) {
    if (error instanceof UncheckableMdxError) return [error.message];
    throw error;
  }
}

/** Rewrite a Markdown body so it compiles as MDX, escaping what MDX reads as code. */
export function markdownToMdx(source: string): MarkdownToMdxResult {
  if (problemsIn(source).length === 0) {
    return { mdx: source, converted: false, removedComments: 0, remainingProblems: [] };
  }

  let removedComments = 0;
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(() => (tree: Root) => {
      visit(tree, "html", (node: Html, index, parent) => {
        if (parent === undefined || index === undefined) return;
        if (!HTML_COMMENT_RE.test(node.value.trim())) return;
        parent.children.splice(index, 1);
        removedComments += 1;
        return index;
      });
    })
    .use(remarkStringify, { bullet: "-", emphasis: "_", fences: true, rule: "-" })
    .data("toMarkdownExtensions", [mdxToMarkdown()]);

  const mdx = String(processor.processSync(source));
  return { mdx, converted: true, removedComments, remainingProblems: problemsIn(mdx) };
}
