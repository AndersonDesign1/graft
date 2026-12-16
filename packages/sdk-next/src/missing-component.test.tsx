import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareMdx } from "./index";
import { MdxBody } from "./mdx";
import { MdxContent } from "./mdx-content";

const CALLOUT = '<Callout type="tip">\n\nKept.\n\n</Callout>';
const INLINE = "Hi <Badge>new</Badge>.";
const Aside = ({ children }: { children?: ReactNode }) => <aside>{children}</aside>;

// The other adapters render a component the body names but the site has no
// entry for as its content alone (sdk-react's MdxContent); both Next paths match.
describe("a component the site has no entry for", () => {
  // MdxBody compiles for development unless NODE_ENV is production, and plain
  // Node has no jsxDEV in react/jsx-runtime. Next supplies it; this test does not.
  beforeEach(() => vi.stubEnv("NODE_ENV", "production"));
  afterEach(() => vi.unstubAllEnvs());

  async function body(source: string, components: Record<string, typeof Aside> = {}) {
    return renderToStaticMarkup(await MdxBody({ source, components }));
  }
  async function content(source: string, components: Record<string, typeof Aside> = {}) {
    const tree = prepareMdx(source);
    return renderToStaticMarkup(<MdxContent tree={tree} components={components} />);
  }

  for (const [name, render] of [
    ["MdxBody", body],
    ["prepareMdx and MdxContent", content],
  ] as const) {
    it(`${name} renders a block's content without the wrapper`, async () => {
      expect(await render(CALLOUT)).toBe("<p>Kept.</p>");
    });

    it(`${name} renders an inline one's text without the wrapper`, async () => {
      expect(await render(INLINE)).toBe("<p>Hi new.</p>");
    });

    it(`${name} still uses a component the site passes`, async () => {
      expect(await render(CALLOUT, { Callout: Aside })).toBe("<aside><p>Kept.</p></aside>");
    });
  }

  it("covers a name with a non-ASCII letter, which MDX also looks up", async () => {
    expect(await body("<Büro>\n\nKept.\n\n</Büro>")).toBe("<p>Kept.</p>");
  });

  it("still compiles a full-trust body that declares the export name itself", async () => {
    const source = "export const graftComponentNames = [];\n\n<Callout>\n\nKept.\n\n</Callout>";
    const element = await MdxBody({
      source,
      components: { Callout: Aside },
      trust: "full",
    });
    expect(renderToStaticMarkup(element)).toBe("<aside><p>Kept.</p></aside>");
  });
});
