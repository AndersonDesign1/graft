import { describe, expect, it } from "vitest";
import { findExecutableMdx, markdownToMdx } from "./index";

describe("markdownToMdx", () => {
  it("returns a body that is already valid MDX byte for byte", () => {
    const source = "# Hello\n\n* one\n* two\n\nSome **bold** text.\n";
    expect(markdownToMdx(source)).toEqual({
      mdx: source,
      converted: false,
      removedComments: 0,
      remainingProblems: [],
    });
  });

  it("escapes braces and angle brackets that MDX would read as code", () => {
    const result = markdownToMdx("Use {curly} braces when a < b.\n");
    expect(result.mdx).toBe("Use \\{curly} braces when a \\< b.\n");
    expect(result.converted).toBe(true);
    expect(result.remainingProblems).toEqual([]);
    expect(findExecutableMdx(result.mdx)).toEqual([]);
  });

  it("leaves code blocks and inline code alone", () => {
    const result = markdownToMdx("Set {a}.\n\n```js\nconst x = { a: 1 };\n```\n\nRun `f({})`.\n");
    expect(result.mdx).toBe("Set \\{a}.\n\n```js\nconst x = { a: 1 };\n```\n\nRun `f({})`.\n");
  });

  it("removes HTML comments, which MDX cannot parse, and counts them", () => {
    const result = markdownToMdx("Before.\n\n<!-- a note -->\n\nAfter.\n");
    expect(result.mdx).toBe("Before.\n\nAfter.\n");
    expect(result.removedComments).toBe(1);
    expect(result.remainingProblems).toEqual([]);
  });

  it("says what is still wrong when raw HTML survives the rewrite", () => {
    const result = markdownToMdx("Line one<br>line two {x}\n");
    expect(result.converted).toBe(true);
    expect(result.remainingProblems).toHaveLength(1);
  });
});
