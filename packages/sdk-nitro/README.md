<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-nitro

**Add a CMS to your Nitro server and send its content from the same routes as the rest of your API.**

It works with Nitro 3 on its own, and in a Nuxt app where you'd rather write the server routes yourself. [Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, so your routes read it directly, with no second service to call.

[Documentation](https://graft.page/docs/nitro) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

On Nuxt 4.6 or newer, use [`@usegraft/sdk-nuxt`](https://www.npmjs.com/package/@usegraft/sdk-nuxt), which sets all of this up for you. Use this package for Nitro 3 on its own, for an older Nuxt 4, or to write the routes yourself.

## Set up

```bash
npm i @usegraft/sdk-nitro @usegraft/core
npm i -D @usegraft/cli
npx graft init      # adds graft.config.ts and a sample page
npx graft compile   # checks the content and builds the index
```

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Serve a page

```ts
// server/utils/graft.ts
import { openStaticIndex } from "@usegraft/core/static";
import { createGraft, type Graft } from "@usegraft/sdk-nitro";
import { collections } from "../../graft.config";

let graft: Promise<Graft<typeof collections>> | undefined;

// Nuxt 4 has no top-level await in server code, so open the index on first use.
export function useGraft() {
  graft ??= openStaticIndex(".graft/index.db")
    .then((index) => createGraft({ index, collections }))
    .catch((error: unknown) => {
      graft = undefined; // let the next request try again
      throw error;
    });
  return graft;
}
```

```ts
// server/api/pages/[slug].get.ts
export default defineEventHandler(async (event) => {
  const graft = await useGraft();
  const page = await graft.getDocument("pages", getRouterParam(event, "slug") ?? "");
  if (!page) throw createError({ statusCode: 404 });
  return page;
});
```

That is a Nuxt 4 route, where the helpers are imported for you. On Nitro 3 alone, turn on the `server/` folder and import them:

```ts
// nitro.config.ts
import { defineConfig } from "nitro";

export default defineConfig({ serverDir: "./server" });
```

```ts
// at the top of server/api/pages/[slug].get.ts
import { createError, defineEventHandler, getRouterParam } from "nitro/h3";
import { useGraft } from "../../utils/graft";
```

`page.data` is typed from your schema, so a renamed field fails the type check. To render the Markdown body, use `prepareMdx` from `@usegraft/core/mdx/prepare`.

## Add forms and agents

`graftHandler` turns Graft's functions and MCP handlers into Nitro routes, once your project is on Postgres. The [guide](https://graft.page/docs/nitro#serve-functions-and-mcp-from-your-app) has the code. It also covers [rate limits behind a proxy](https://graft.page/docs/nitro#rate-limits-count-the-real-caller).

## What it runs on

| You run            | Server underneath   |
| ------------------ | ------------------- |
| Nuxt 4             | nitropack 2 on h3 1 |
| Nuxt 5             | Nitro 3 on h3 2     |
| Nitro 3 on its own | h3 2                |

## Where it fits

A Graft site needs three packages: this one, [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core) and [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli). The editor and the MCP server come with the CLI, which is a development dependency, so neither goes into your built site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-nitro/CHANGELOG.md)
