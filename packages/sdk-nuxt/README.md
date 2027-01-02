<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-nuxt

**Add a CMS to your Nuxt app as a module: turn it on in your config, then read content in any page with nothing to import.**

Pages are rendered on the server with their content in them, so search engines and first-time visitors see it straight away. [Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database. Your team edits it in a browser, and AI agents edit it over MCP.

[Documentation](https://graft.page/docs/nuxt) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Nothing to import.** `useGraftContent`, `useGraftList` and `useGraftSearch` work in any page.
- **Content in the first paint.** Reads run on the server, then over HTTP when a visitor moves to another page.
- **Types from your schema.** `page.data.title` is typed, so a renamed field fails the type check.
- **Markdown with your Vue components**, through `<GraftMdx>`.

## Set up

```bash
npx @usegraft/cli@latest init   # installs Graft, then adds graft.config.ts and a sample page
```

`init` adds three packages: `@usegraft/sdk-nuxt`, `@usegraft/core` and, as a development dependency, `@usegraft/cli`. It also connects coding agents such as Claude Code, Cursor and Codex to your content.

Turn on the module:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["@usegraft/sdk-nuxt"],
  graft: { contentApi: true },
});
```

Pages also read content in the browser, so your collections need a file of their own, away from your server functions:

```ts
// graft.collections.ts
import { defineCollection, field, mergePrimitives } from "@usegraft/core";
import * as primitives from "./graft/index.collections";

export const pages = defineCollection({
  name: "pages",
  fields: {
    title: field.string(),
    tagline: field.string({ optional: true }),
  },
});

export const siteCollections = { pages };
export const { collections } = mergePrimitives([{ collections: siteCollections }, primitives]);
```

```ts
// graft.config.ts
import { mergePrimitives } from "@usegraft/core";
import * as primitives from "./graft";
import { siteCollections } from "./graft.collections";

export const index = "static";
export const { collections, functions } = mergePrimitives([
  { collections: siteCollections },
  primitives,
]);
```

Then run `npx graft compile`. It checks the content and builds the index.

You need Nuxt 4.6 or newer, or Nuxt 5, and Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Show a page

```vue
<!-- app/pages/[slug].vue -->
<script setup lang="ts">
const route = useRoute();
const { data: page } = await useGraftContent("pages", () => String(route.params.slug));
if (!page.value) throw createError({ statusCode: 404, statusMessage: "Page not found" });
</script>

<template>
  <article v-if="page">
    <h1>{{ page.data.title }}</h1>
  </article>
</template>
```

Run `npx graft dev -- nuxt dev` and open `/home`. Edit `content/pages/home.mdx`, refresh, and the change is there.

In a server route, `useGraft()` gives you the same typed reads. The guide shows how to [render the Markdown body](https://graft.page/docs/nuxt#render-mdx-with-vue-components).

## Options

| Option       | Default             | What it turns on                                                 |
| ------------ | ------------------- | ---------------------------------------------------------------- |
| `contentApi` | `false`             | `GET /api/content/v1/*`, which the page composables read through |
| `functions`  | `false`             | `POST /api/fn/:name`, for forms and other visitor data           |
| `mcp`        | `false`             | `POST /api/mcp`, so agents can edit the live site                |
| `config`     | `"graft.config.ts"` | Where your Graft config is                                       |

`functions` and `mcp` need Postgres, and [a few more packages](https://graft.page/docs/nuxt#serve-functions-and-mcp-from-your-app).

## Start a new site instead

One command makes a Nuxt site with sample content and Studio, the browser editor, already set up:

```bash
npm create graft@latest my-site -- --framework nuxt
```

## Where it fits

A Graft site needs three packages: this one, [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core) and [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli). The editor and the MCP server come with the CLI, which is a development dependency, so neither goes into your built site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-nuxt/CHANGELOG.md)
