/**
 * The Hero, Picture and Button blocks that `graft add` copies into a project,
 * rendered through `MdxBody` the way a site renders a page.
 *
 * They live in packages/registry as files to copy, not as a module, so this
 * loads them from there. Rendering through MdxBody rather than calling the
 * components directly matters: MDX wraps a body written on its own lines in a
 * paragraph, and the default trust refuses anything a snippet must not need.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { MdxBody, type MdxComponents } from "./mdx";

/** Each block's component name and the registry item that ships it. */
const BLOCKS = { Hero: "hero", Picture: "picture", Button: "button" } as const;

const registryFile = (path: string): string =>
  fileURLToPath(new URL(`../../registry/registry/${path}`, import.meta.url));

type Block = (props: Record<string, unknown>) => ReactElement | null;
const components: MdxComponents = {};

beforeAll(async () => {
  for (const [name, item] of Object.entries(BLOCKS)) {
    const path = registryFile(`${item}/components/${name}.tsx`);
    // SAFETY: each file exports a function component under its own name; the
    // tests below render every one of them, so a missing export fails there.
    const module = (await import(/* @vite-ignore */ path)) as Record<string, Block>;
    components[name] = module[name];
  }
});

async function render(source: string): Promise<string> {
  return renderToStaticMarkup(await MdxBody({ source, components }));
}

/** The MDX Studio inserts for a block, from the declaration `graft add` copies. */
function snippet(name: keyof typeof BLOCKS): string {
  const spec = JSON.parse(
    readFileSync(registryFile(`${BLOCKS[name]}/editor/${name}.json`), "utf8"),
  );
  return String(spec.snippet);
}

const HERO_52 =
  '<h2 class="hero-title" data-size="52" style="font-size:clamp(31px, 6.84vw, 52px);overflow-wrap:break-word">';

describe("Hero", () => {
  it("renders the snippet Studio inserts, under the default trust", async () => {
    expect(await render(snippet("Hero"))).toBe(
      '<section class="hero hero-center hero-bg-soft" data-align="center" data-background="soft" style="text-align:center">' +
        `${HERO_52}Say what you do in a few words</h2>` +
        '<div class="hero-text"><p>One or two sentences that tell people why they should stay.</p></div>' +
        '<p class="hero-actions"><a class="button-link button-link-filled">Find out more</a></p>' +
        "</section>",
    );
  });

  it("uses the declared defaults when a prop is missing, and shows no button without words", async () => {
    expect(await render('<Hero title="Fresh bread" />')).toBe(
      '<section class="hero hero-center hero-bg-soft" data-align="center" data-background="soft" style="text-align:center">' +
        `${HERO_52}Fresh bread</h2></section>`,
    );
  });

  it("sets the heading at its size in pixels, shrinking on a phone", async () => {
    const sizes = await Promise.all(
      ["72", "36px", "28"].map((size) => render(`<Hero title="T" size="${size}" />`)),
    );
    expect(sizes.map((html) => /font-size:([^;"]+)/.exec(html)?.[1])).toEqual([
      "clamp(43px, 9.47vw, 72px)",
      "clamp(28px, 4.74vw, 36px)",
      "clamp(28px, 3.68vw, 28px)",
    ]);
  });

  it("keeps a size inside 20 to 96, and falls back to the default for anything else", async () => {
    const cases = {
      "200": "96",
      "5": "20",
      "-5": "20",
      "-5px": "20",
      "+60": "60",
      big: "52",
      "": "52",
    };
    for (const [size, px] of Object.entries(cases)) {
      const html = await render(`<Hero title="T" size="${size}" />`);
      expect(/data-size="(\d+)"/.exec(html)?.[1], size).toBe(px);
    }
  });

  it("falls back to the default alignment and background for an unknown value", async () => {
    expect(await render('<Hero title="T" align="right" background="loud" />')).toMatch(
      /^<section class="hero hero-center hero-bg-soft"/,
    );
    expect(await render('<Hero title="T" align="left" background="bold" />')).toMatch(
      /^<section class="hero hero-left hero-bg-bold" data-align="left" data-background="bold" style="text-align:start">/,
    );
  });

  it("links the button, and drops a link that would run script", async () => {
    const button = async (link: string) =>
      /<a [^>]*>/.exec(await render(`<Hero title="T" button="Go" link="${link}" />`))?.[0];
    expect(await button("/menu")).toBe('<a class="button-link button-link-filled" href="/menu">');
    expect(await button("https://example.com/menu")).toBe(
      '<a class="button-link button-link-filled" href="https://example.com/menu">',
    );
    expect(await button("javascript:alert(1)")).toBe('<a class="button-link button-link-filled">');
    expect(await button("JaVa\tScRiPt:alert(1)")).toBe(
      '<a class="button-link button-link-filled">',
    );
  });

  it("renders nothing when it has nothing to show", async () => {
    expect(await render('<Hero title="  " size="52" />')).toBe("");
  });

  it("treats an attribute written without a value as empty", async () => {
    expect(await render("<Hero title />")).toBe("");
    expect(await render('<Hero title="T" size button="Go" link />')).toBe(
      '<section class="hero hero-center hero-bg-soft" data-align="center" data-background="soft" style="text-align:center">' +
        '<h2 class="hero-title" data-size="52" style="font-size:clamp(31px, 6.84vw, 52px);overflow-wrap:break-word">T</h2>' +
        '<p class="hero-actions"><a class="button-link button-link-filled">Go</a></p></section>',
    );
    expect(await render('<Hero title="T" button />')).toBe(
      '<section class="hero hero-center hero-bg-soft" data-align="center" data-background="soft" style="text-align:center">' +
        `${HERO_52}T</h2></section>`,
    );
  });
});

describe("Picture", () => {
  it("renders nothing for the snippet until it has a picture", async () => {
    expect(await render(snippet("Picture"))).toBe("");
  });

  it("serves an asset key from the public folder, at the default width, with its caption", async () => {
    expect(
      await render(
        '<Picture src="pages/home/shop.jpg" alt="The green shop front">\n\nOpen from seven.\n\n</Picture>',
      ),
    ).toBe(
      '<figure class="picture" data-width="800" style="max-width:800px;margin-inline:auto">' +
        '<img class="picture-img" src="/pages/home/shop.jpg" alt="The green shop front" loading="lazy" decoding="async" style="display:block;width:100%;height:auto"/>' +
        '<figcaption class="picture-caption"><p>Open from seven.</p></figcaption></figure>',
    );
  });

  it("sets the width in pixels, inside 160 to 960, or the full width", async () => {
    const cases = {
      "480": "480",
      "2000": "960",
      "10": "160",
      "-5": "160",
      "-480px": "160",
      wide: "800",
      full: "full",
    };
    for (const [width, expected] of Object.entries(cases)) {
      const html = await render(`<Picture src="a.jpg" width="${width}" />`);
      expect(/data-width="(\w+)"/.exec(html)?.[1], width).toBe(expected);
    }
    expect(await render('<Picture src="a.jpg" width="full" />')).toMatch(
      /^<figure class="picture picture-full" data-width="full" style="margin-inline:0">/,
    );
  });

  it("uses a path or web address as written, and refuses other schemes", async () => {
    const src = async (value: string) =>
      /src="([^"]*)"/.exec(await render(`<Picture src="${value}" />`))?.[1];
    expect(await src("/images/a.jpg")).toBe("/images/a.jpg");
    expect(await src("https://example.com/a.jpg")).toBe("https://example.com/a.jpg");
    expect(await render('<Picture src="javascript:alert(1)" />')).toBe("");
    expect(await render('<Picture src="data:image/svg+xml,x" />')).toBe("");
  });

  it("treats an attribute written without a value as empty", async () => {
    expect(await render("<Picture src />")).toBe("");
    expect(await render('<Picture src="a.jpg" alt width />')).toBe(
      '<figure class="picture" data-width="800" style="max-width:800px;margin-inline:auto">' +
        '<img class="picture-img" src="/a.jpg" alt="" loading="lazy" decoding="async" style="display:block;width:100%;height:auto"/></figure>',
    );
  });
});

describe("Button", () => {
  it("renders the snippet Studio inserts, with its words outside a paragraph", async () => {
    expect(await render(snippet("Button"))).toBe(
      '<div class="button-row button-row-left" data-align="left" style="text-align:start">' +
        '<a class="button-link button-link-filled" data-variant="filled">Get in touch</a></div>',
    );
  });

  it("links, styles and aligns the button from its props", async () => {
    expect(
      await render(
        '<Button link="/contact" variant="outline" align="center">\nBook a table\n</Button>',
      ),
    ).toBe(
      '<div class="button-row button-row-center" data-align="center" style="text-align:center">' +
        '<a class="button-link button-link-outline" data-variant="outline" href="/contact">Book a table</a></div>',
    );
  });

  it("falls back to filled and left for unknown values, and drops a script link", async () => {
    expect(
      await render('<Button link="javascript:alert(1)" variant="loud" align="right">Go</Button>'),
    ).toBe(
      '<div class="button-row button-row-left" data-align="left" style="text-align:start">' +
        '<a class="button-link button-link-filled" data-variant="filled">Go</a></div>',
    );
  });

  it("keeps words written as two paragraphs on one line", async () => {
    expect(await render('<Button link="/menu">\n\nSee the menu\n\nand prices\n\n</Button>')).toBe(
      '<div class="button-row button-row-left" data-align="left" style="text-align:start">' +
        '<a class="button-link button-link-filled" data-variant="filled" href="/menu">' +
        "See the menu and prices</a></div>",
    );
  });

  it("keeps words in a site's own paragraph component on one line", async () => {
    const withParagraph: MdxComponents = {
      ...components,
      p: ({ children }: { children?: ReactNode }) => <p className="prose">{children}</p>,
    };
    const html = renderToStaticMarkup(
      await MdxBody({
        source: '<Button link="/menu">\n\nSee the **menu**\n\nand prices\n\n</Button>',
        components: withParagraph,
      }),
    );
    expect(html).toBe(
      '<div class="button-row button-row-left" data-align="left" style="text-align:start">' +
        '<a class="button-link button-link-filled" data-variant="filled" href="/menu">' +
        "See the <strong>menu</strong> and prices</a></div>",
    );
  });

  it("keeps inline formatting written on the same line as the tag", async () => {
    expect(await render("<Button>Go **now**</Button>")).toBe(
      '<div class="button-row button-row-left" data-align="left" style="text-align:start">' +
        '<a class="button-link button-link-filled" data-variant="filled">Go <strong>now</strong></a></div>',
    );
  });

  it("treats a link written without a value as no link", async () => {
    expect(await render("<Button link>Go</Button>")).toBe(
      '<div class="button-row button-row-left" data-align="left" style="text-align:start">' +
        '<a class="button-link button-link-filled" data-variant="filled">Go</a></div>',
    );
  });

  it("renders nothing without words", async () => {
    expect(await render('<Button link="/contact" />')).toBe("");
    expect(await render('<Button link="/contact">\n\n</Button>')).toBe("");
  });
});
