<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-react-router

**Add a CMS to your React Router app and load its content in your route loaders, the way you load everything else.**

Pages arrive with their content already in the HTML, and your database never reaches the browser. [Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database. Your team edits it in a browser, and AI agents edit it over MCP.

[Documentation](https://graft.page/docs/react-router) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Markdown with your components.** The loader prepares the page as plain data, and it renders the same on the server and in the browser.
- **Your database stays on the server.** The client lives in a `.server.ts` file, and React Router fails the build if the browser would load it.
- **Types from your schema.** They carry from the loader to your component, so a renamed field fails the type check.

## Set up

```bash
npm i @usegraft/sdk-react-router @usegraft/core
npm i -D @usegraft/cli
npx graft init      # adds graft.config.ts and a sample page
npx graft compile   # checks the content and builds the index
```

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content. React Router 8 itself needs Node.js 22.22 or newer.

## Show a page

```ts
// app/lib/graft.server.ts
import { openStaticIndex } from "@usegraft/core/db/static";
import { createGraft } from "@usegraft/sdk-react-router";
import { collections } from "../../graft.config";

export const graft = createGraft({
  index: await openStaticIndex(".graft/index.db"),
  collections,
});
```

```tsx
// app/routes/page.tsx
import { MdxContent } from "@usegraft/sdk-react-router/mdx";
import { prepareMdx } from "@usegraft/sdk-react-router/server";
import { graft } from "../lib/graft.server";
import type { Route } from "./+types/page";

export async function loader({ params }: Route.LoaderArgs) {
  const page = await graft.getDocument("pages", params.slug);
  if (!page) throw new Response("Not found", { status: 404 });
  return { title: page.data.title, body: prepareMdx(page.body) };
}

export default function Page({ loaderData }: Route.ComponentProps) {
  return (
    <article>
      <h1>{loaderData.title}</h1>
      <MdxContent tree={loaderData.body} />
    </article>
  );
}
```

Add `route(":slug", "routes/page.tsx")` to `app/routes.ts`. Then run `npx graft dev -- react-router dev` and open `/home`. Edit `content/pages/home.mdx`, refresh, and the change is there.

The body can use the components you pass in `components`, and it can't run code. By default, Graft refuses `{expressions}`, `import` and `export` in content, and removes unsafe addresses such as `javascript:` while keeping the text around them. So a writer or an agent can add a page without being able to run anything on your server.

## What it runs on

React Router 7 and 8 in framework mode, which is where loaders run on a server. To read content in the browser, for a search box say, use [`@usegraft/sdk-react`](https://www.npmjs.com/package/@usegraft/sdk-react).

## Add forms and agents

When visitors need to send you data, or an agent needs to edit the live site, move to Postgres and serve both from the same app. The [guide](https://graft.page/docs/react-router#serve-functions-and-mcp-from-your-app) has the routes.

## Start a new site instead

One command makes a React Router site with sample content and Studio, the browser editor, already set up:

```bash
npm create graft@latest my-site -- --framework react-router
```

## Where it fits

Your app needs three packages: this one, `@usegraft/core` and the CLI, which stays a development dependency. Sign-in, file storage and the database client are already in `@usegraft/core`, and your app loads only what you import. MCP is a separate package, because only a site that agents edit needs it.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-react-router/CHANGELOG.md)
