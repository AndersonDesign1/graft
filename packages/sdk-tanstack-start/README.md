<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-tanstack-start

**Add a CMS to your TanStack Start app and read its content with full TypeScript types.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/tanstack-start) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Types from your schema.** They carry through the server function and the loader to your component.
- **Markdown with your components.** The server prepares the page as plain data, and it renders the same on the server and in the browser.
- **Your database stays on the server.** You read through a server function, so the client never reaches the browser bundle.

## Set up

```bash
npm i @usegraft/sdk-tanstack-start @usegraft/core @usegraft/db
npm i -D @usegraft/cli
npx graft init      # adds graft.config.ts and a sample page
npx graft compile   # checks the content and builds the index
```

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Show a page

```ts
// src/lib/graft.server.ts
import { openStaticIndex } from "@usegraft/db";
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

The body can use the components you pass in `components`, and it can't run code. Graft refuses `{expressions}`, `import` and `export` in content and removes unsafe link addresses, so a writer or an agent can add a page without being able to run anything on your server.

## Add forms and agents

When visitors need to send you data, or an agent needs to edit the live site, move to Postgres and serve both from the same app. The [guide](https://graft.page/docs/tanstack-start#serve-functions-and-mcp-from-your-app) has the routes.

## Start a new site instead

One command makes a TanStack Start site with sample content and Studio, the browser editor, already set up:

```bash
npm create graft@latest my-site -- --framework tanstack-start
```

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. Sign-in, file storage, MCP and the editor are separate, and the CLI stays a development dependency.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-tanstack-start/CHANGELOG.md)
