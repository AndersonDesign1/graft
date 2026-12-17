import { compile, run } from "@mdx-js/mdx";
import { assertSafeMdx, remarkExportComponentNames, rehypeSafeUrls } from "@usegraft/mdx-safety";
import { COMPONENT_NAMES_EXPORT } from "@usegraft/mdx-safety/tree";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as runtime from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MdxBody, ownComponents, type MdxComponents } from "./mdx";
import { withStandIns } from "./missing-components";

/**
 * The restricted path as it was before MdxBody rendered a tree: check the body,
 * compile it, run the compiled code. Kept here so the two can be compared.
 */
async function renderCompiled(source: string, components?: MdxComponents): Promise<string> {
  assertSafeMdx(source.trim());
  const compiled = String(
    await compile(source.trim(), {
      outputFormat: "function-body",
      remarkPlugins: [remarkGfm, remarkExportComponentNames],
      rehypePlugins: [rehypeSafeUrls],
      development: false,
    }),
  );
  const module = await run(compiled, { ...runtime, baseUrl: import.meta.url });
  const Content = module.default;
  return renderToStaticMarkup(
    <Content
      components={withStandIns(ownComponents(components), module[COMPONENT_NAMES_EXPORT])}
    />,
  );
}

async function renderNow(source: string, components?: MdxComponents): Promise<string> {
  const el = await MdxBody({ source, components });
  return renderToStaticMarkup(el);
}

function Callout({ children, type }: { children?: ReactNode; type?: string }) {
  return (
    <aside data-type={type}>
      <div>{children}</div>
    </aside>
  );
}
function Badge({ label }: { label?: string }) {
  return <b>{label}</b>;
}
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  return (
    <a className="site" href={href}>
      {children}
    </a>
  );
}

function H1({ children }: { children?: ReactNode }) {
  return <h1 className="big">{children}</h1>;
}

const SITE: MdxComponents = { Callout, Badge, a: Link, h1: H1 };

const CASES: Record<string, string> = {
  headings: "# One\n\n## Two\n\n### Three\n\n#### Four",
  "paragraphs and emphasis":
    "Some *emphasis*, **strong**, ***both*** and ~~struck~~ text.\n\nSecond paragraph.",
  "unordered list": "- one\n- two\n  - nested\n- three",
  "ordered list": "1. one\n2. two\n3. three",
  "loose list": "- one\n\n- two\n\n- three",
  "task list": "- [x] done\n- [ ] todo",
  table: "| A | B |\n| - | -: |\n| 1 | 2 |\n| 3 | 4 |",
  "code block with language": "```ts\nconst a = 1;\n```",
  "code block without language": "```\nplain\n```",
  "indented code": "    indented code",
  "inline code": "Use `pnpm test` here.",
  links:
    '[Docs](/docs) [rel](../up) [anchor](#top) [web](https://example.com/a?b=1) [mail](mailto:a@b.co) [tel](tel:123) [title](/x "A title")',
  "javascript link": "[bad](javascript:alert(1)) and [worse](JaVaScRiPt:alert(1))",
  "data link": "[d](data:text/html;base64,AAAA)",
  images: '![alt text](/a.png "Title") ![](https://example.com/b.jpg)',
  "javascript image": "![x](javascript:alert(1))",
  blockquote: "> quoted\n>\n> > nested",
  "thematic break": "above\n\n---\n\nbelow",
  "hard break": "line one  \nline two",
  "html void tags": 'line<br />after\n\n<hr />\n\n<img src="/i.png" alt="i" />',
  "html element": '<div className="box" id="x">Hello <em>there</em></div>',
  "html with style": '<span style="color: red; font-size: 2em">red</span>',
  autolink: "Visit https://example.com now.",
  "footnote-free escapes": "\\*not emphasis\\* and a &amp; entity and &copy;",
  "block component": 'Before.\n\n<Callout type="note">\n\nInside **bold**.\n\n</Callout>\n\nAfter.',
  "component with props and children": '<Callout type="warn">Plain *child*</Callout>',
  "self-closing component": '<Badge label="beta" />',
  "boolean prop": "<Callout flag>x</Callout>",
  "component in a list": '- <Badge label="a" />\n- <Badge label="b" />',
  "component inline": 'Text with <Badge label="inline" /> inside.',
  "missing component": "<Missing>kept *content*</Missing>\n\n<Gone />",
  "missing component inline": "A <Missing>word</Missing> here.",
  "nested missing and known": "<Wrapper>\n\n<Callout>deep</Callout>\n\n</Wrapper>",
  "tag override": '[site](/a) and <a href="/b">raw</a>',
  "mdx comment-free fragment": "<>\n\nin a fragment\n\n</>",
  "heading with link": "## See [docs](/docs)",
  "table with inline": "| a | b |\n| - | - |\n| `c` | [d](/d) |",
  "table alignments": "| L | C | R |\n| :- | :-: | -: |\n| a | b | c |",
  "two components on a line": '<Badge label="a" /> <Badge label="b" />',
  "component then text": '<Badge label="a" /> and text',
  "tag override on markdown heading": "# Title\n\n<h1>raw heading</h1>",
  footnote: "Text[^1].\n\n[^1]: The note.",
  "strikethrough and autolink literal": "~~gone~~ www.example.com",
  "html comment-free entity in attribute": '<Callout type="a &amp; b">x</Callout>',
  "uppercase html tag": "<BR />\n\n<DIV>caps</DIV>",
  "empty-ish": "   \n\n  ",
};

beforeEach(() => vi.stubEnv("NODE_ENV", "production"));
afterEach(() => vi.unstubAllEnvs());

describe("restricted MdxBody renders the same markup as compiling and running the body", () => {
  for (const [name, source] of Object.entries(CASES)) {
    it(name, async () => {
      expect(await renderNow(source, SITE)).toBe(
        source.trim() ? await renderCompiled(source, SITE) : "",
      );
    });
    it(`${name} (no components)`, async () => {
      expect(await renderNow(source)).toBe(source.trim() ? await renderCompiled(source) : "");
    });
  }

  it("wraps the body in the map's wrapper, with the components it was given", async () => {
    function Layout({ children, components }: { children?: ReactNode; components?: object }) {
      return <article data-has-components={String(Boolean(components))}>{children}</article>;
    }
    const map = { ...SITE, wrapper: Layout };
    const source = "# Title\n\n<Callout>Inside</Callout>";
    const now = await renderNow(source, map);
    expect(now).toBe(await renderCompiled(source, map));
    expect(now).toBe(
      '<article data-has-components="true"><h1 class="big">Title</h1>\n<aside><div>Inside</div></aside></article>',
    );
  });

  it("resolves a namespaced component through nested entries", async () => {
    function Card({ children }: { children?: ReactNode }) {
      return <section className="card">{children}</section>;
    }
    // SAFETY: compiled MDX reads nested entries for `UI.Card`; the flat type
    // has no room for a namespace object.
    const map = { ...SITE, UI: { Card } } as unknown as MdxComponents;
    const source = "<UI.Card>hello</UI.Card>";
    const now = await renderNow(source, map);
    expect(now).toBe(await renderCompiled(source, map));
    expect(now).toBe('<section class="card">hello</section>');
  });

  it("does not resolve a namespace through inherited properties", async () => {
    const source = "<UI.constructor>hello</UI.constructor>";
    const map = { ...SITE, UI: {} } as unknown as MdxComponents;
    expect(await renderNow(source, map)).toBe("hello");
  });
});

function mdxFilesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (entry === "node_modules") return [];
    return statSync(path).isDirectory() ? mdxFilesUnder(path) : path.endsWith(".mdx") ? [path] : [];
  });
}

function stripFrontmatter(raw: string): string {
  return raw.startsWith("---") ? raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "") : raw;
}

describe("every safe body under examples/*/content", () => {
  const root = resolve(import.meta.dirname, "../../../examples");
  const files = readdirSync(root).flatMap((example) => {
    const content = join(root, example, "content");
    try {
      return mdxFilesUnder(content);
    } catch {
      return [];
    }
  });

  it("finds the example content", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  const safe: Array<{ file: string; body: string }> = [];
  for (const file of files) {
    const body = stripFrontmatter(readFileSync(file, "utf8"));
    try {
      assertSafeMdx(body);
      safe.push({ file, body });
    } catch {
      // Refused before and after; not part of the parity corpus.
    }
  }

  it("has a corpus", () => {
    expect(safe.length).toBeGreaterThan(20);
  });

  for (const { file, body } of safe) {
    it(file.slice(root.length + 1), async () => {
      expect(await renderNow(body, SITE)).toBe(await renderCompiled(body, SITE));
    });
  }
});

describe("restricted MdxBody still refuses what the restricted rule refused", () => {
  const refused: Record<string, string> = {
    expression: "Total: {1+1}",
    "block expression": "{1+1}",
    import: 'import X from "x";\n\n<X />',
    export: "export const a = 1;\n\nHi",
    "spread attribute": "<Callout {...props}>x</Callout>",
    "attribute expression": "<Callout type={1+1}>x</Callout>",
    script: "<script>alert(1)</script>",
    "event handler": '<div onClick="x()">y</div>',
    unparseable: "<Callout",
  };
  for (const [name, source] of Object.entries(refused)) {
    it(name, async () => {
      await expect(MdxBody({ source })).rejects.toMatchObject({
        name: "GraftError",
        code: "INPUT_VALIDATION_FAILED",
      });
      await expect(MdxBody({ source, trust: "restricted" })).rejects.toMatchObject({
        code: "INPUT_VALIDATION_FAILED",
      });
    });
  }
});

describe("restricted MdxBody evaluates nothing", () => {
  it("hands the renderer a tree of data, not a compiled component", async () => {
    const el = await MdxBody({ source: "# Hi\n\n<Callout>x</Callout>" });
    const props = el?.props as { tree?: unknown; code?: unknown };
    expect(Array.isArray(props.tree)).toBe(true);
    expect(JSON.parse(JSON.stringify(props.tree))).toEqual(props.tree);
    expect(props.code).toBeUndefined();
  });

  it("renders in development, where the compiled path needs the dev JSX runtime", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(await renderNow("Hello **there**")).toBe("<p>Hello <strong>there</strong></p>");
  });

  it("full trust still compiles and runs the body", async () => {
    const el = await MdxBody({ source: "{1 + 1}", trust: "full" });
    const props = el?.props as { tree?: unknown; components?: unknown };
    expect(props.tree).toBeUndefined();
    expect(renderToStaticMarkup(el)).toBe("2");
  });
});
