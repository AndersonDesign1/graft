<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-astro

**Add a CMS to your Astro site without slowing it down: your content is built into the HTML, and Graft sends no JavaScript to your visitors.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your posts, docs and pages as Markdown in your own repository, the way many Astro sites already do. It adds what plain files don't have: an editor your team can open in a browser, a check on every file, and a safe way for AI agents to make changes.

[Documentation](https://graft.page/docs/astro) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **HTML only.** `MdxContent` renders Markdown and your Astro components on the server.
- **Nothing to host.** A prerendered site reads the content while it builds, so you deploy plain files.
- **Types from your schema.** `page.data.title` is typed in your page's frontmatter, with no generated code.

## Set up

```bash
npx @usegraft/cli@latest init   # installs Graft, then adds graft.config.ts and a sample page
npx graft compile               # checks the content and builds the index
```

`init` adds three packages: `@usegraft/sdk-astro`, `@usegraft/core` and, as a development dependency, `@usegraft/cli`. It also connects coding agents such as Claude Code, Cursor and Codex to your content.

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content. Astro 7 itself needs Node.js 22.23.4 or newer.

## Show a page

```ts
// src/lib/graft.ts
import { openStaticIndex } from "@usegraft/core/static";
import { createGraft } from "@usegraft/sdk-astro";
import { collections } from "../../graft.config";

export const graft = createGraft({
  index: await openStaticIndex(".graft/index.db"),
  collections,
});
```

```astro
---
// src/pages/[slug].astro
import { MdxContent } from "@usegraft/sdk-astro/mdx";
import { graft } from "../lib/graft";

export async function getStaticPaths() {
  const pages = await graft.listContent("pages");
  return pages.map((page) => ({ params: { slug: page.slug } }));
}

const page = await graft.getDocument("pages", Astro.params.slug!);
if (!page) return new Response("Not found", { status: 404 });
---

<h1>{page.data.title}</h1>
<MdxContent source={page.body} />
```

Run `npx graft dev -- astro dev --ignore-lock` and open `/home`. Edit `content/pages/home.mdx`, refresh, and the change is there. The flag keeps Astro 7 running when an AI agent starts it.

The body can use the components you pass in `components`, and it can't run code. By default, Graft refuses `{expressions}`, `import` and `export` in content, and removes unsafe addresses such as `javascript:` while keeping the text around them. So a writer or an agent can add a page without being able to run anything on your server.

## Add forms and agents

When visitors need to send you data, or an agent needs to edit the live site, move to Postgres and serve both from the same app. The [guide](https://graft.page/docs/astro#serve-functions-and-mcp-from-your-app) has the routes.

## Start a new site instead

One command makes an Astro site with sample content and Studio, the browser editor, already set up:

```bash
npm create graft@latest my-site -- --framework astro
```

## Where it fits

A Graft site needs three packages: this one, [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core) and [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli). The editor and the MCP server come with the CLI, which is a development dependency, so neither goes into your built site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-astro/CHANGELOG.md)
