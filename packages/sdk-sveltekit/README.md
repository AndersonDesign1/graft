<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-sveltekit

**Add a CMS to your SvelteKit app and keep it light: content loads on the server, and no Markdown parser is sent to the browser.**

You read a page in a `load` function, the way you load everything else, and show it with your own Svelte components. [Graft CMS](https://graft.page) is an open-source CMS that keeps that content as Markdown in your own repository, or in your own Postgres database, with a browser editor for your team and MCP for your AI agents.

[Documentation](https://graft.page/docs/sveltekit) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Markdown with your Svelte components.** The page renders on the server and hydrates without a Markdown parser in the browser.
- **Server only.** The client lives in `src/lib/server/`, which SvelteKit never sends to the browser.
- **Types from your schema.** What you return from `load` is typed in the page, so a renamed field fails the type check.

## Set up

```bash
npx @usegraft/cli@latest init   # installs Graft, then adds graft.config.ts and a sample page
npx graft compile               # checks the content and builds the index
```

`init` adds three packages: `@usegraft/sdk-sveltekit`, `@usegraft/core` and, as a development dependency, `@usegraft/cli`. It also connects coding agents such as Claude Code, Cursor and Codex to your content.

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Show a page

```ts
// src/lib/server/graft.ts
import { openStaticIndex } from "@usegraft/core/static";
import { createGraft } from "@usegraft/sdk-sveltekit";
import { collections } from "../../../graft.config";

export const graft = createGraft({
  index: await openStaticIndex(".graft/index.db"),
  collections,
});
```

```ts
// src/routes/[slug]/+page.server.ts
import { error } from "@sveltejs/kit";
import { prepareMdx } from "@usegraft/sdk-sveltekit/server";
import { graft } from "../../lib/server/graft";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = async ({ params }) => {
  const page = await graft.getDocument("pages", params.slug);
  if (!page) error(404);
  return { page, body: prepareMdx(page.body) };
};
```

```svelte
<!-- src/routes/[slug]/+page.svelte -->
<script lang="ts">
  import { MdxContent } from "@usegraft/sdk-sveltekit/mdx";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<h1>{data.page.data.title}</h1>
<MdxContent tree={data.body} />
```

Run `npx graft dev -- vite dev` and open `/home`. Edit `content/pages/home.mdx`, refresh, and the change is there.

The body can use the components you pass in `components`, and it can't run code. By default, Graft refuses `{expressions}`, `import` and `export` in content, and removes unsafe addresses such as `javascript:` while keeping the text around them. So a writer or an agent can add a page without being able to run anything on your server.

## What it runs on

SvelteKit 2 and 3. SvelteKit 3 needs Node.js 22.17 or newer. Every change to Graft is tested against a real app on each one.

## Add forms and agents

When visitors need to send you data, or an agent needs to edit the live site, move to Postgres and serve both from the same app. The [guide](https://graft.page/docs/sveltekit#serve-functions-and-mcp-from-your-app) has the routes.

## Start a new site instead

One command makes a SvelteKit site with sample content and Studio, the browser editor, already set up:

```bash
npm create graft@latest my-site -- --framework sveltekit
```

## Where it fits

A Graft site needs three packages: this one, [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core) and [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli). The editor and the MCP server come with the CLI, which is a development dependency, so neither goes into your built site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-sveltekit/CHANGELOG.md)
