import { prepareMdx } from "@usegraft/mdx-safety/prepare";
import type { MdxTree } from "@usegraft/mdx-safety/tree";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MdxContent } from "./mdx";

const render = (tree: MdxTree, components = {}) =>
  renderToStaticMarkup(<MdxContent tree={tree} components={components} />);

function Callout({ type, children }: { type?: string; children?: ReactNode }) {
  return <aside className={`callout callout-${type}`}>{children}</aside>;
}

describe("MdxContent for React", () => {
  afterEach(() => vi.restoreAllMocks());

  it("renders a prepared body: Markdown, a GFM table and a component from the map", () => {
    const tree = prepareMdx(
      'Some **bold**.\n\n| a |\n| - |\n| 1 |\n\n<Callout type="tip">\n\nInside *it*.\n\n</Callout>',
    );
    // No whitespace between table parts: the browser would drop it, and the
    // page would not hydrate.
    expect(render(tree, { Callout })).toBe(
      "<p>Some <strong>bold</strong>.</p>\n" +
        "<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>\n" +
        '<aside class="callout callout-tip"><p>Inside <em>it</em>.</p></aside>',
    );
  });

  it("renders a component it has no entry for as its content alone", () => {
    expect(render(prepareMdx('<Callout type="tip">\n\nKept.\n\n</Callout>'))).toBe("<p>Kept.</p>");
  });

  it("gives React its own names for HTML attributes, without a warning", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    const tree = prepareMdx(
      '<div className="box" style="color: red; --gap: 2px">\n\n<label htmlFor="x">L</label>\n\n</div>\n\nSee <time dateTime="2026-01-01">then</time>.',
      { trust: "full" },
    );
    expect(render(tree)).toBe(
      '<div class="box" style="color:red;--gap:2px"><p><label for="x">L</label></p></div>\n' +
        '<p>See <time dateTime="2026-01-01">then</time>.</p>',
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it("drops a style attribute from restricted content", () => {
    const tree = prepareMdx('<div style="position: fixed" className="box">\n\nx\n\n</div>');
    expect(render(tree)).toBe('<div class="box"><p>x</p></div>');
  });

  it("keeps a semicolon inside a quoted or bracketed style value", () => {
    const tree: MdxTree = [
      {
        type: "element",
        tag: "p",
        props: { style: 'background: url("a;b.png"); content: "x;y"; color: red' },
        children: [],
      },
    ];
    expect(render(tree)).toBe(
      '<p style="background:url(&quot;a;b.png&quot;);content:&quot;x;y&quot;;color:red"></p>',
    );
  });

  it("maps boolean attributes React spells in camel case, and renders an uppercase void tag as an empty lowercase one", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    const tree: MdxTree = [
      { type: "element", tag: "input", props: { autofocus: true, readonly: true }, children: [] },
      { type: "element", tag: "BR", props: {}, children: [{ type: "text", value: "lost" }] },
    ];
    expect(render(tree)).toBe('<input autofocus="" readOnly=""/><br/>');
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([]);
  });

  it("keeps the case of SVG elements, which React and the browser both need", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    const tree = prepareMdx(
      '<svg viewBox="0 0 10 10">\n  <linearGradient id="g" />\n  <foreignObject width="10" height="10" />\n</svg>',
    );
    const markup = render(tree);
    expect(markup).toContain("<linearGradient");
    expect(markup).toContain("<foreignObject");
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([]);
  });

  it("drops scripts, handlers and raw HTML from a tree built by hand", () => {
    const tree: MdxTree = [
      { type: "element", tag: "SCRIPT", props: {}, children: [{ type: "text", value: "x()" }] },
      {
        type: "element",
        tag: "p",
        props: { class: "kept", onclick: "steal()", dangerouslySetInnerHTML: "<b>raw</b>" },
        children: [{ type: "text", value: "Safe text." }],
      },
      { type: "component", name: "Callout", props: { onError: "steal()" }, children: [] },
    ];
    expect(render(tree, { Callout })).toBe(
      '<p class="kept">Safe text.</p><aside class="callout callout-undefined"></aside>',
    );
  });

  it("renders nothing for an empty tree", () => {
    expect(render([])).toBe("");
  });
});

describe("MdxContent element overrides", () => {
  const Link = ({ href, children }: { href?: string; children?: ReactNode }) => (
    <a href={href} data-link="">
      {children}
    </a>
  );
  const Heading = ({ children }: { children?: ReactNode }) => <h1 id="top">{children}</h1>;

  it("renders Markdown elements through an entry for their tag, as compiled MDX did", () => {
    expect(render(prepareMdx("# Hi\n\n[docs](/docs)"), { a: Link, h1: Heading })).toBe(
      '<h1 id="top">Hi</h1>\n<p><a href="/docs" data-link="">docs</a></p>',
    );
  });

  it("never renders a dropped element through an entry for its tag", () => {
    const Script = () => <b>ran</b>;
    const tree: MdxTree = [
      { type: "element", tag: "script", props: {}, children: [{ type: "text", value: "x()" }] },
    ];
    expect(render(tree, { script: Script })).toBe("");
  });
});
