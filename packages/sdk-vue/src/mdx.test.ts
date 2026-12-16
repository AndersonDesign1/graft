/**
 * prepareMdx and MdxContent together, the way an app uses them: prepare a tree
 * on the server, render it with Vue's own server renderer.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, defineComponent, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { MdxContent, type MdxComponents, type MdxTree } from "./mdx";
import { prepareMdx } from "./server";

const Callout = defineComponent({
  props: { tone: { type: String, default: "note" } },
  setup(props, { slots }) {
    return () => h("aside", { class: `callout-${props.tone}` }, slots.default?.());
  },
});

function renderTree(tree: MdxTree, components: MdxComponents = { Callout }) {
  return renderToString(createSSRApp({ render: () => h(MdxContent, { tree, components }) }));
}

function render(source: string, components: MdxComponents = { Callout }, trust?: "full") {
  return renderTree(prepareMdx(source, { trust }), components);
}

afterEach(() => vi.restoreAllMocks());

describe("MdxContent component lookup", () => {
  it("does not resolve built-in names through the component map's prototype", async () => {
    for (const source of ["<constructor.constructor />", "<toString.call />"]) {
      expect(await render(source), source).toBe("<!--[--><!--[--><!--]--><!--]-->");
    }
  });
});

describe("MdxContent component overrides", () => {
  const Link = defineComponent({
    props: { href: String },
    setup(props, { slots }) {
      return () => h("a", { href: props.href, "data-link": "" }, slots.default?.());
    },
  });
  const Heading = defineComponent({
    setup(_, { slots }) {
      return () => h("h1", { id: "top" }, slots.default?.());
    },
  });

  it("renders Markdown elements through an entry for their tag, as compiled MDX did", async () => {
    expect(await render("# Hi\n\n[docs](/docs)", { a: Link, h1: Heading })).toBe(
      '<!--[--><h1 id="top">Hi</h1>\n<p><a href="/docs" data-link>docs</a></p><!--]-->',
    );
  });

  it("never renders a dropped element through an entry for its tag", async () => {
    const Script = defineComponent({ setup: () => () => h("b", "ran") });
    const tree: MdxTree = [
      { type: "element", tag: "script", props: {}, children: [{ type: "text", value: "x()" }] },
    ];
    expect(await renderTree(tree, { script: Script })).not.toContain("ran");
  });

  it("gives a component with no content no default slot, so its own fallback shows", async () => {
    const Badge = defineComponent({
      setup(_, { slots }) {
        return () => h("span", slots.default ? slots.default() : "fallback");
      },
    });
    expect(await render("<Badge />", { Badge })).toBe("<!--[--><span>fallback</span><!--]-->");
  });
});

describe("prepareMdx + MdxContent", () => {
  it("renders Markdown, GFM tables and components with their content as a slot, without a Vue warning", async () => {
    const warn = vi.spyOn(console, "warn");
    const html = await render(
      '# Hello\n\nSome **bold**.\n\n<Callout tone="warn">\n\nMind *this*.\n\n</Callout>\n\n| a | b |\n| - | - |\n| 1 | 2 |',
    );
    expect(html).toBe(
      "<!--[--><h1>Hello</h1>\n<p>Some <strong>bold</strong>.</p>\n" +
        '<aside class="callout-warn"><p>Mind <em>this</em>.</p></aside>\n' +
        "<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table><!--]-->",
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("renders the attribute names authors write in JSX as HTML attributes", async () => {
    const html = await render('<label htmlFor="x" className="box">a</label>', {}, "full");
    expect(html).toBe('<!--[--><p><label for="x" class="box">a</label></p><!--]-->');
  });

  it("drops a javascript: link under restricted trust, which Vue would otherwise render as it is", async () => {
    const html = await render("[Read more](javascript:alert(document.cookie)) and [ok](/docs)");
    expect(html).toBe('<!--[--><p><a>Read more</a> and <a href="/docs">ok</a></p><!--]-->');
    expect(await render("[x](javascript:void(0))", {}, "full")).toContain(
      'href="javascript:void(0)"',
    );
  });

  it("refuses executable MDX before preparing it", () => {
    expect(() => prepareMdx("{process.env.SECRET}")).toThrow(/can't be rendered/);
    expect(() => prepareMdx("<script>alert(1)</script>")).toThrow(/can't be rendered/);
    expect(() => prepareMdx('import X from "x";\n\nHi', { trust: "full" })).toThrow(
      /can't be rendered/,
    );
  });

  it("drops scripting, handlers and raw-HTML attributes from a tree it is given", async () => {
    const tree: MdxTree = [
      {
        type: "element",
        tag: "script",
        props: {},
        children: [{ type: "text", value: "x()" }],
      },
      {
        type: "element",
        tag: "p",
        props: {
          onclick: "x()",
          innerHTML: "<b>x</b>",
          id: "ok",
          ref: "r",
          is: "vue:Foo",
        },
        children: [{ type: "text", value: "hi" }],
      },
    ];
    expect(await renderTree(tree)).toBe('<!--[--><p id="ok">hi</p><!--]-->');
  });

  it("renders a component it has no entry for as its content alone, as the other adapters do", async () => {
    const warn = vi.spyOn(console, "warn");
    expect(await render('<Callout type="tip">\n\nKept.\n\n</Callout>', {})).toContain(
      "<p>Kept.</p>",
    );
    expect(await render("Hi <Badge>new</Badge>.", {})).toContain("Hi <!--[-->new<!--]-->.");
    expect(warn).not.toHaveBeenCalled();
  });

  it("renders nothing for an empty body", async () => {
    expect(prepareMdx("  \n ")).toEqual([]);
    expect(await render("")).toBe("<!---->");
  });
});

describe("MdxContent given a string where a tree belongs", () => {
  const RAN = "__graftVueMdxContentRan";
  afterEach(() => {
    Reflect.deleteProperty(globalThis, RAN);
  });

  it("does not run it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const code = `globalThis.${RAN} = true; return { default: () => null };`;
    // What an app passed before MdxContent took a tree: the `code` prop.
    const props = { code };
    try {
      // @ts-expect-error `code` is no longer a prop, and `tree` is required.
      await renderToString(createSSRApp({ render: () => h(MdxContent, props) }));
    } catch {
      // There is no tree to render; only whether the string ran matters here.
    }
    expect(Object.hasOwn(globalThis, RAN)).toBe(false);
  });
});
