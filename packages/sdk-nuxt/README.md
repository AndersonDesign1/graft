<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-nuxt

**Add a CMS to your Nuxt app with one line in your config.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository and checks every file against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/nuxt) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Nothing to import.** `useGraftContent`, `useGraftList` and `useGraftSearch` work in any page.
- **Content in the first paint.** Reads run on the server, then over HTTP when a visitor moves to another page.
- **Types from your schema.** `page.data.title` is typed, so a renamed field fails the type check.
- **Markdown with your Vue components**, through `<GraftMdx>`.

## Set up

```bash
npm i @usegraft/sdk-nuxt @usegraft/core
npm i -D @usegraft/cli
npx graft init      # adds graft.config.ts and a sample page
npx graft compile   # checks the content and builds the index
```

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["@usegraft/sdk-nuxt"],
  graft: { contentApi: true },
});
```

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

Graft is split into small packages, so your app installs only the parts it uses. Sign-in, file storage, MCP and the editor are separate, and the CLI stays a development dependency.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-nuxt/CHANGELOG.md)
