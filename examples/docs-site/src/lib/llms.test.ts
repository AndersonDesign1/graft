import { describe, expect, it } from "vitest";
import {
  componentsToMarkdown,
  renderDocMarkdown,
  renderLlmsFull,
  renderLlmsIndex,
  textResponse,
} from "./llms";
import type { DocNavSection } from "./nav";

const sections: DocNavSection[] = [
  {
    section: "Start here",
    entries: [
      { slug: "what-is-graft", title: "What is Graft", description: "The short version." },
      { slug: "getting-started", title: "Getting started", description: "Zero to a page." },
    ],
  },
  {
    section: "Reference",
    entries: [{ slug: "errors", title: "Error reference", description: "All 42 codes." }],
  },
];

const ORIGIN = "https://graft.example";

describe("renderLlmsIndex", () => {
  const index = renderLlmsIndex(sections, ORIGIN);

  it("opens with the H1 and a blockquote summary, per llmstxt.org", () => {
    const [first, , third] = index.split("\n");
    expect(first).toBe("# Graft");
    expect(third.startsWith("> ")).toBe(true);
  });

  it("keeps the sidebar's section order and names", () => {
    expect(index.match(/^## .+$/gm)).toEqual(["## Start here", "## Reference"]);
  });

  it("links to the .md, not the HTML page — the point is to skip the parse", () => {
    expect(index).toContain(
      "- [Getting started](https://graft.example/docs/getting-started.md): Zero to a page.",
    );
    expect(index).not.toContain("](https://graft.example/docs/getting-started)");
  });

  it("resolves links against whatever origin served the request", () => {
    expect(renderLlmsIndex(sections, "http://localhost:4321")).toContain(
      "http://localhost:4321/docs/errors.md",
    );
  });
});

describe("renderDocMarkdown", () => {
  it("gives the body a single H1 and its summary, so the file stands alone", () => {
    expect(
      renderDocMarkdown({
        title: "Schema",
        description: "defineCollection and field builders.",
        body: "\n## defineCollection\n\nDefine collections.\n\n",
      }),
    ).toBe(
      "# Schema\n\n> defineCollection and field builders.\n\n## defineCollection\n\nDefine collections.\n",
    );
  });
});

describe("renderLlmsFull", () => {
  const bodies = new Map([
    [
      "what-is-graft",
      { title: "What is Graft", description: "The short version.", body: "Prose." },
    ],
    ["errors", { title: "Error reference", description: "All 42 codes.", body: "## Codes" }],
  ]);

  it("inlines the documents it has, in reading order, with their source URLs", () => {
    const full = renderLlmsFull(sections, bodies, ORIGIN);

    expect(full.indexOf("# What is Graft")).toBeLessThan(full.indexOf("# Error reference"));
    expect(full).toContain("<!-- source: https://graft.example/docs/what-is-graft -->");
    expect(full).toContain("<!-- section: Reference -->");
  });

  it("skips a nav entry with no body rather than emitting an empty document", () => {
    // docsNav and listContent are two reads; a document can appear in one and
    // not the other for the moment between a compile and a request.
    const full = renderLlmsFull(sections, bodies, ORIGIN);

    expect(full).not.toContain("Getting started");
    expect(full.match(/^# .+$/gm)).toEqual([
      "# Graft — full documentation",
      "# What is Graft",
      "# Error reference",
    ]);
  });
});

describe("textResponse", () => {
  it("declares utf-8 and is cacheable at the edge but never stale-wrong", () => {
    const response = textResponse("body", "text/markdown");

    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("cache-control")).toContain("stale-while-revalidate");
  });
});

/**
 * The rendering above is origin-agnostic by design, which is exactly why the
 * localhost bug survived: every unit test passed while the deployed file
 * pointed at a dev server. The origin is supplied by the route, and a
 * prerendered route can only get it from `site`. So this guards the config.
 */
describe("the configured site origin", () => {
  it("is an absolute https origin, because prerendered routes have no request", async () => {
    const { readFileSync } = await import("node:fs");
    const config = readFileSync(new URL("../../astro.config.mjs", import.meta.url), "utf8");
    const site = config.match(/^\s*site:\s*"([^"]+)"/m)?.[1];

    expect(site, "astro.config.mjs declares no `site`").toBeDefined();
    expect(site).toMatch(/^https:\/\//);
    expect(site).not.toMatch(/localhost/);
  });
});

describe("componentsToMarkdown", () => {
  it("turns the site's components into the Markdown they stand for", () => {
    const body = [
      '<p className="kicker">Read content anywhere.</p>',
      "",
      '<TierBadge tier="postgres" />',
      "",
      '<Callout label="Run a dry run first" type="danger">',
      "  Always run it without --apply first.",
      "",
      "  Then read the report.",
      "</Callout>",
      "",
      '<Tabs labels="npm, pnpm">',
      "<Tab>",
      "npm i x",
      "</Tab>",
      "<Tab>",
      "pnpm add x",
      "</Tab>",
      "</Tabs>",
      "",
      "<DocCards>",
      '  <DocCard title="Schema" href="/docs/schema" icon="typescript">',
      "    Describe your collections.",
      "  </DocCard>",
      "</DocCards>",
    ].join("\n");

    expect(componentsToMarkdown(body)).toBe(
      [
        "*Read content anywhere.*",
        "",
        "> Needs the Postgres storage engine.",
        "",
        "> **Run a dry run first.**",
        "> Always run it without --apply first.",
        ">",
        "> Then read the report.",
        "",
        "**npm:**",
        "npm i x",
        "**pnpm:**",
        "pnpm add x",
        "",
        "- [Schema](/docs/schema): Describe your collections.",
      ].join("\n"),
    );
  });

  it("leaves components inside code fences alone", () => {
    const body = ["```mdx", '<Callout label="Note">', "  Text.", "</Callout>", "```"].join("\n");
    expect(componentsToMarkdown(body)).toBe(body);
  });

  it("keeps a question mark instead of adding a period to a callout label", () => {
    const body = ['<Callout label="Prefer an agent?" type="note">', "Text.", "</Callout>"].join(
      "\n",
    );
    expect(componentsToMarkdown(body)).toBe("> **Prefer an agent?**\n> Text.");
  });

  it("turns an agent prompt into a labelled quote", () => {
    const body = [
      "<AgentPrompt>",
      "  Add Graft to this project following",
      "  https://graft.page/docs/getting-started.md.",
      "</AgentPrompt>",
      "",
      "## Next",
    ].join("\n");
    expect(componentsToMarkdown(body)).toBe(
      [
        "> **Prompt for a coding agent:**",
        "> Add Graft to this project following",
        "> https://graft.page/docs/getting-started.md.",
        "",
        "## Next",
      ].join("\n"),
    );
  });

  it("drops Markdown comment lines outside code fences, and keeps them inside", () => {
    const body = [
      '[//]: # "recorded: decide"',
      "Text.",
      '[//]: # "end recorded"',
      "```md",
      '[//]: # "shown as an example"',
      "```",
    ].join("\n");
    expect(componentsToMarkdown(body)).toBe(
      ["Text.", "```md", '[//]: # "shown as an example"', "```"].join("\n"),
    );
  });

  it("keeps a code block's note, which tells two blocks with one file name apart", () => {
    const body = ['<CodeBlock title="lib/graft.ts" note="static engine">', "</CodeBlock>"].join(
      "\n",
    );
    expect(componentsToMarkdown(body)).toBe("`lib/graft.ts` (static engine):");
  });

  it("prints a folded change in full, and drops the page's filter", () => {
    const body = [
      '<ChangeFilter packages="assets, mcp" />',
      "",
      '<ChangeGroup count="2" open>',
      "",
      "### Breaking changes",
      "",
      '<Change packages="assets, mcp" commit="af56d82">',
      "",
      "#### `put` returns a URL",
      "",
      "Send it with the upload.",
      "",
      "</Change>",
      "",
      '<Change packages="mcp">',
      "",
      "#### One more",
      "",
      "</Change>",
      "",
      "</ChangeGroup>",
    ].join("\n");
    expect(componentsToMarkdown(body).trim()).toBe(
      [
        "### Breaking changes",
        "",
        "#### `put` returns a URL",
        "",
        "Send it with the upload.",
        "",
        "Packages: assets, mcp. Commit: [af56d82](https://github.com/AndersonDesign1/graft/commit/af56d82).",
        "",
        "#### One more",
        "",
        "Packages: mcp.",
      ].join("\n"),
    );
  });
});
