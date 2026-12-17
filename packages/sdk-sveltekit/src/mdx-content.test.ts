import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import type { MdxComponents } from "./mdx/index.js";
import type { MdxNode, MdxTree } from "./server.js";
import MdxContent from "./mdx/MdxContent.svelte";
import Boom from "./test-fixtures/Boom.svelte";
import CustomLink from "./test-fixtures/CustomLink.svelte";

function html(tree: MdxTree, components?: MdxComponents): string {
  return render(MdxContent, { props: { tree, components } }).body.replace(/<!--[^>]*-->/g, "");
}

const link: MdxNode = {
  type: "element",
  tag: "a",
  props: { href: "/docs" },
  children: [{ type: "text", value: "Docs" }],
};

describe("MdxContent element overrides", () => {
  it("renders a plain element when components has no entry for the tag", () => {
    expect(html([link])).toBe('<a href="/docs">Docs</a>');
  });

  it("renders the component under the tag name for an element, with its props and children", () => {
    expect(html([link], { a: CustomLink })).toBe(
      '<a class="custom-link" data-href="/docs" href="/docs">Docs</a>',
    );
  });

  it("finds an all-capitals tag under its lowercase name", () => {
    const tree: MdxTree = [{ ...link, tag: "A" }];
    expect(html(tree, { a: CustomLink })).toBe(
      '<a class="custom-link" data-href="/docs" href="/docs">Docs</a>',
    );
  });

  it("never renders a dropped element, even when components has an entry for it", () => {
    const tree: MdxTree = [
      {
        type: "element",
        tag: "script",
        props: {},
        children: [{ type: "text", value: "alert(1)" }],
      },
    ];
    expect(html(tree, { script: Boom })).toBe("");
  });

  it("does not use a key components inherits from Object.prototype", () => {
    const tree: MdxTree = [{ type: "element", tag: "toString", props: {}, children: [] }];
    expect(html(tree, {})).toBe("<toString></toString>");
  });
});
