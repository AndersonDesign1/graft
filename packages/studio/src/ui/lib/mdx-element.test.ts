import { describe, expect, it } from "vitest";
import { elementSummary, parseInline, parseMdxElement, type MdxElement } from "./mdx-element";

/** The real block from examples/docs-site/content/docs/what-is-graft.mdx. */
const DOC_CARDS = `<DocCards>
  <DocCard title="Getting started" href="/docs/getting-started">
    Init a project, compile MDX, read it typed.
  </DocCard>
  <DocCard title="Reading content" href="/docs/reading-content">
    Next, Astro, and SvelteKit SDK surfaces.
  </DocCard>
</DocCards>`;

describe("parseMdxElement", () => {
  it("reads the nested block that motivated this", () => {
    const el = parseMdxElement(DOC_CARDS);
    expect(el?.name).toBe("DocCards");
    expect(el?.children).toHaveLength(2);

    const first = el?.children[0] as MdxElement;
    expect(first.name).toBe("DocCard");
    expect(first.attributes).toEqual([
      { name: "title", value: "Getting started", expression: false },
      { name: "href", value: "/docs/getting-started", expression: false },
    ]);
    expect(elementSummary(first)).toBe("Init a project, compile MDX, read it typed.");
  });

  it("handles self-closing elements", () => {
    const el = parseMdxElement('<Callout type="warn" />');
    expect(el?.selfClosing).toBe(true);
    expect(el?.attributes[0]).toEqual({ name: "type", value: "warn", expression: false });
  });

  it("keeps expression attributes as their source text", () => {
    const el = parseMdxElement("<Chart data={rows.filter((r) => r.n > 1)} live />");
    expect(el?.attributes).toEqual([
      { name: "data", value: "rows.filter((r) => r.n > 1)", expression: true },
      { name: "live", value: "true", expression: true },
    ]);
  });

  it("does not end an expression on a brace inside a string", () => {
    const el = parseMdxElement(`<X label={"a}b"} />`);
    expect(el?.attributes[0]?.value).toBe(`"a}b"`);
  });

  it("accepts single-quoted attribute values", () => {
    expect(parseMdxElement(`<X title='hi' />`)?.attributes[0]?.value).toBe("hi");
  });

  it("accepts dotted component names", () => {
    expect(parseMdxElement("<Tabs.Panel>body</Tabs.Panel>")?.name).toBe("Tabs.Panel");
  });

  // Everything below must refuse, because the block falls back to showing its
  // source and that is always safe — a card that hid content would not be.
  it.each([
    ["a lowercase HTML tag", "<div>hi</div>"],
    ["plain text", "just words"],
    ["an unclosed element", "<DocCards><DocCard /></DocCards"],
    ["a mismatched closing tag", "<A>hi</B>"],
    ["two root elements", "<A />\n<B />"],
    ["trailing text after the element", "<A />tail"],
    ["spread props", "<A {...props} />"],
    ["an expression child", "<A>{count}</A>"],
    ["an unterminated attribute string", '<A title="x />'],
    ["an unterminated expression", "<A data={oops />"],
  ])("refuses %s", (_label, source) => {
    expect(parseMdxElement(source)).toBeNull();
  });

  it("refuses an element whose child element is malformed", () => {
    expect(parseMdxElement("<A><B {...x} /></A>")).toBeNull();
  });
});

describe("parseInline", () => {
  it("renders the forms component bodies actually use", () => {
    expect(parseInline("Every function is a **stateless** handler (`Request`).")).toEqual([
      { kind: "text", value: "Every function is a " },
      { kind: "strong", value: "stateless" },
      { kind: "text", value: " handler (" },
      { kind: "code", value: "Request" },
      { kind: "text", value: ")." },
    ]);
  });

  it("keeps a link's text and drops only its target", () => {
    expect(parseInline("see [the docs](/docs/x) now")).toEqual([
      { kind: "text", value: "see " },
      { kind: "text", value: "the docs" },
      { kind: "text", value: " now" },
    ]);
  });

  it("leaves unmatched syntax as plain text", () => {
    expect(parseInline("a ** dangling")).toEqual([{ kind: "text", value: "a ** dangling" }]);
  });

  it.each([
    ["[", "[".repeat(50_000)],
    ["**", "**a ".repeat(15_000)],
    ["`", "`a`".repeat(1) + "``".repeat(25_000)],
    ["]( with a distant close", "[".repeat(50_000) + "](x"],
  ])("stays fast on a long run of %s openers", (_name, input) => {
    const started = performance.now();
    parseInline(input);
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("matches the pattern it replaced on mixed input", () => {
    const old = /\*\*(.+?)\*\*|`([^`]+?)`|\[(.+?)\]\([^)]*\)/g;
    const reference = (text: string) => {
      const out: unknown[] = [];
      let at = 0;
      const push = (kind: string, value: string) => value && out.push({ kind, value });
      for (const m of text.matchAll(old)) {
        push("text", text.slice(at, m.index));
        if (m[1] !== undefined) push("strong", m[1]);
        else if (m[2] !== undefined) push("code", m[2]);
        else push("text", m[3] ?? "");
        at = (m.index ?? 0) + m[0].length;
      }
      push("text", text.slice(at));
      return out;
    };
    const parts = ["**", "`", "[", "](", ")", "a", " ", "\n", "]", "(", "*"];
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let n = 0; n < 3000; n += 1) {
      let input = "";
      for (let k = next() % 14; k > 0; k -= 1) input += parts[next() % parts.length];
      expect(parseInline(input), JSON.stringify(input)).toEqual(reference(input));
    }
  });

  it("emits nothing for empty input", () => {
    expect(parseInline("")).toEqual([]);
  });

  // The reason `_emphasis_` is not supported at all: a lazy underscore pair
  // matches across two snake_case identifiers and eats the underscores. In a
  // CMS for technical content that is a correctness bug, not a missing feature.
  it.each([
    "call graft_add then graft_compile",
    "content_index and data_records",
    "a _lone underscore",
  ])("leaves underscores alone in %s", (source) => {
    expect(parseInline(source)).toEqual([{ kind: "text", value: source }]);
  });
});
