/**
 * The render-time plugins, run the way an MDX compile runs them: remark over a
 * parsed MDX tree, rehype over a hast tree. sdk-next and sdk-vue drive them
 * through a real compile in their own tests.
 */
import remarkMdx from "remark-mdx";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import {
  isSafeUrl,
  rehypeSafeUrls,
  remarkExportComponentNames,
  remarkRefuseModules,
} from "./render";
import { COMPONENT_NAMES_EXPORT } from "./tree";

describe("isSafeUrl", () => {
  it("keeps relative URLs and the schemes that only navigate", () => {
    for (const url of ["/docs", "#top", "page?x=1", "https://a.test", "mailto:a@b.c", "tel:+1"]) {
      expect(isSafeUrl(url), url).toBe(true);
    }
  });

  it("refuses script schemes, including ones hidden by case, whitespace or control characters", () => {
    for (const url of [
      "javascript:alert(1)",
      "JavaScript:x",
      "java\tscript:x",
      " data:text/html,x",
      "vbscript:x",
    ]) {
      expect(isSafeUrl(url), JSON.stringify(url)).toBe(false);
    }
  });
});

describe("rehypeSafeUrls", () => {
  /** The hast and MDX JSX node fields the plugin reads. */
  interface TreeNode {
    type: string;
    tagName?: string;
    name?: string;
    properties?: Record<string, unknown>;
    attributes?: { type: string; name?: string; value?: unknown }[];
    children?: TreeNode[];
  }

  const run = (tree: TreeNode): TreeNode => {
    rehypeSafeUrls()(tree);
    return tree;
  };

  it("drops unsafe URL properties on elements and keeps safe ones and everything else", () => {
    const tree = run({
      type: "root",
      children: [
        {
          type: "element",
          tagName: "a",
          properties: { href: "javascript:x", title: "t" },
          children: [],
        },
        { type: "element", tagName: "a", properties: { href: "https://ok.test" }, children: [] },
        {
          type: "element",
          tagName: "img",
          properties: { srcSet: ["/a.png 1x,", "javascript:x 2x"] },
          children: [],
        },
      ],
    });
    expect(tree).toEqual({
      type: "root",
      children: [
        { type: "element", tagName: "a", properties: { title: "t" }, children: [] },
        { type: "element", tagName: "a", properties: { href: "https://ok.test" }, children: [] },
        { type: "element", tagName: "img", properties: {}, children: [] },
      ],
    });
  });

  it("drops style attributes on elements and JSX, and keeps other attributes", () => {
    const tree = run({
      type: "root",
      children: [
        {
          type: "element",
          tagName: "div",
          properties: { style: "position:fixed", title: "t" },
          children: [],
        },
        {
          type: "mdxJsxFlowElement",
          name: "div",
          attributes: [
            { type: "mdxJsxAttribute", name: "style", value: "position:fixed" },
            { type: "mdxJsxAttribute", name: "title", value: "t" },
          ],
          children: [],
        },
      ],
    });
    expect(tree.children?.[0]?.properties).toEqual({ title: "t" });
    expect(tree.children?.[1]?.attributes).toEqual([
      { type: "mdxJsxAttribute", name: "title", value: "t" },
    ]);
  });

  it("drops unsafe URL attributes on JSX components, nested anywhere", () => {
    const tree = run({
      type: "root",
      children: [
        {
          type: "element",
          tagName: "p",
          properties: {},
          children: [
            {
              type: "mdxJsxTextElement",
              name: "Card",
              attributes: [
                { type: "mdxJsxAttribute", name: "href", value: "javascript:x" },
                { type: "mdxJsxAttribute", name: "xlink:href", value: "javascript:x" },
                { type: "mdxJsxAttribute", name: "xlink:href", value: "/fine" },
                { type: "mdxJsxAttribute", name: "label", value: "javascript:x is only text here" },
              ],
              children: [],
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(tree)).toBe(
      JSON.stringify({
        type: "root",
        children: [
          {
            type: "element",
            tagName: "p",
            properties: {},
            children: [
              {
                type: "mdxJsxTextElement",
                name: "Card",
                attributes: [
                  { type: "mdxJsxAttribute", name: "xlink:href", value: "/fine" },
                  {
                    type: "mdxJsxAttribute",
                    name: "label",
                    value: "javascript:x is only text here",
                  },
                ],
                children: [],
              },
            ],
          },
        ],
      }),
    );
  });
});

describe("remarkRefuseModules", () => {
  const check = (source: string): void => {
    const processor = unified().use(remarkParse).use(remarkMdx).use(remarkRefuseModules);
    processor.runSync(processor.parse(source));
  };

  it("refuses a body that imports or re-exports a module", () => {
    for (const source of ['import X from "x";\n\nHi', 'export { y } from "y";\n\nHi']) {
      expect(() => check(source), source).toThrow(
        expect.objectContaining({
          code: "INPUT_VALIDATION_FAILED",
          details: { reason: "mdx-import" },
        }),
      );
    }
  });

  it("lets prose that only mentions an import through", () => {
    expect(() =>
      check('Write `import X from "x"` at the top.\n\n```js\nimport y from "y";\n```'),
    ).not.toThrow();
    expect(() => check("export const local = 1;\n\nHi")).not.toThrow();
  });
});

describe("remarkExportComponentNames", () => {
  /** The names the added export lists, or null when it adds none. */
  const exported = (source: string): string[] | null => {
    const processor = unified()
      .use(remarkParse)
      .use(remarkMdx)
      .use(remarkRefuseModules)
      .use(remarkExportComponentNames);
    const tree = processor.runSync(processor.parse(source));
    // Plain data from here: the export the plugin appended, if it added one.
    const children = JSON.parse(JSON.stringify(tree)).children ?? [];
    const last = children.at(-1);
    if (last?.type !== "mdxjsEsm") return null;
    const [declarator] = last.data.estree.body[0].declaration.declarations;
    expect(declarator.id.name).toBe(COMPONENT_NAMES_EXPORT);
    return declarator.init.elements.map((element: { value: string }) => element.value);
  };

  it("lists each component a body uses once, block and inline, in order", () => {
    expect(
      exported(
        '<Faq>\n\n<Callout type="tip">\n\nHi <Badge>new</Badge> <Badge />.\n\n</Callout>\n\n</Faq>',
      ),
    ).toEqual(["Badge", "Callout", "Faq"]);
  });

  it("lists every name MDX looks up as a component, Unicode and underscore included", () => {
    expect(exported("<Büro>Kept.</Büro> <_Note /> <Ünits />")).toEqual(["Büro", "_Note", "Ünits"]);
  });

  it("adds nothing when the body already declares the name, as a full-trust body may", () => {
    expect(exported("export const graftComponentNames = [];\n\n<Callout />")).toBeNull();
  });

  it("leaves out HTML elements and members, which MDX does not look up by that name", () => {
    expect(exported('<div><span>x</span></div>\n\n<ui.Card title="x" />')).toBeNull();
  });

  it("adds nothing to a body with no components", () => {
    expect(exported("# Title\n\nProse.")).toBeNull();
  });
});
