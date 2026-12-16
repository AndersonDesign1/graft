import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { prepareMdx } from "./index";
import { MdxContent } from "./mdx-content";

const RAN = "__graftNextMdxContentRan";

afterEach(() => {
  Reflect.deleteProperty(globalThis, RAN);
});

describe("the Pages Router path", () => {
  it("prepares a body into a tree and renders it", () => {
    const tree = prepareMdx("Made with **Graft**.\n\n[Docs](/docs) and [bad](javascript:alert(1))");
    expect(renderToStaticMarkup(<MdxContent tree={tree} />)).toBe(
      '<p>Made with <strong>Graft</strong>.</p>\n<p><a href="/docs">Docs</a> and <a>bad</a></p>',
    );
  });

  it("renders nothing for an empty body", () => {
    expect(prepareMdx("  \n ")).toEqual([]);
    expect(renderToStaticMarkup(<MdxContent tree={prepareMdx("")} />)).toBe("");
  });

  it("refuses executable MDX under every trust level", () => {
    for (const trust of ["restricted", "full"] as const) {
      for (const body of ["{globalThis.process.env.SECRET}", 'import X from "x";\n\n<X />']) {
        expect(() => prepareMdx(body, { trust })).toThrow(/can't be rendered/);
      }
    }
  });
});

describe("MdxContent given a string where a tree belongs", () => {
  it("does not run it", () => {
    const code = `globalThis.${RAN} = true; return { default: () => null };`;
    // What an app passed before MdxContent took a tree: the `code` prop.
    const props = { code };
    try {
      // @ts-expect-error `code` is no longer a prop, and `tree` is required.
      renderToStaticMarkup(<MdxContent {...props} />);
    } catch {
      // There is no tree to render; only whether the string ran matters here.
    }
    expect(Object.hasOwn(globalThis, RAN)).toBe(false);
  });
});
