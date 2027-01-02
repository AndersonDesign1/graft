<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-tanstack-start

**Add a CMS to your TanStack Start app and get the same type safety for your content that you chose it for in your routes.**

You read content in a server function, and the types carry through the loader to your component, so a renamed field is an error in your editor and not a blank space on your site. [Graft CMS](https://graft.page) is an open-source CMS that keeps your content in your own repository or Postgres database, where your team edits it in a browser and AI agents edit it over MCP.

[Documentation](https://graft.page/docs/tanstack-start) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Types from your schema.** They carry through the server function and the loader to your component.
- **Markdown with your components.** The server prepares the page as plain data, and it renders the same on the server and in the browser.
- **Your database stays on the server.** You read through a server function, so the client never reaches the browser bundle.

## Set up

```bash
npx @usegraft/cli@latest init   # installs Graft, then adds graft.config.ts and a sample page
npx graft compile               # checks the content and builds the index
```

`init` adds three packages: `@usegraft/sdk-tanstack-start`, `@usegraft/core` and, as a development dependency, `@usegraft/cli`. It also connects coding agents such as Claude Code, Cursor and Codex to your content.

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Show a page

```ts
// src/lib/graft.server.ts
import { openStaticIndex } from "@usegraft/core/static";
import { createGraft } from "@usegraft/sdk-tanstack-start";
import { collections } from "../../graft.config";

export const graft = createGraft({
  index: await openStaticIndex(".graft/index.db"),
  collections,
});
```

```tsx
// src/routes/$slug.tsx
import { createFileRoute, notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { MdxContent } from "@usegraft/sdk-tanstack-start/mdx";
import { prepareMdx } from "@usegraft/sdk-tanstack-start/server";
import { graft } from "../lib/graft.server";

const getPage = createServerFn({ method: "GET" })
  .validator((slug: string) => slug)
  .handler(async ({ data: slug }) => {
    const page = await graft.getDocument("pages", slug);
    return page ? { title: page.data.title, body: prepareMdx(page.body) } : null;
  });

export const Route = createFileRoute("/$slug")({
  loader: async ({ params }) => {
    const page = await getPage({ data: params.slug });
    if (!page) throw notFound();
    return page;
  },
  component: Page,
});

function Page() {
  const page = Route.useLoaderData();
  return (
    <article>
      <h1>{page.title}</h1>
      <MdxContent tree={page.body} />
    </article>
  );
}
```

A TanStack Start loader also runs in the browser, so keep every read inside a server function.

Run `npx graft dev -- vite dev` and open `/home`. Edit `content/pages/home.mdx`, refresh, and the change is there.

The body can use the components you pass in `components`, and it can't run code. By default, Graft refuses `{expressions}`, `import` and `export` in content, and removes unsafe addresses such as `javascript:` while keeping the text around them. So a writer or an agent can add a page without being able to run anything on your server.

## Add forms and agents

When visitors need to send you data, or an agent needs to edit the live site, move to Postgres and serve both from the same app. The [guide](https://graft.page/docs/tanstack-start#serve-functions-and-mcp-from-your-app) has the routes.

## Start a new site instead

One command makes a TanStack Start site with sample content and Studio, the browser editor, already set up:

```bash
npm create graft@latest my-site -- --framework tanstack-start
```

## Where it fits

A Graft site needs three packages: this one, [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core) and [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli). The editor and the MCP server come with the CLI, which is a development dependency, so neither goes into your built site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-tanstack-start/CHANGELOG.md)
