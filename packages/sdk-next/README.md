<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-next

**Add a CMS to your Next.js app and read its content with full TypeScript types.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/next) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Types from your schema.** `page.data.title` is a `string` because your schema says so, and a misspelled field fails the build.
- **One read per document.** When a layout and a page ask for the same page, Graft reads it once per request.
- **Markdown with your components.** `MdxBody` renders on the server and sends no MDX parser to the browser.
- **Refresh only what changed.** On Postgres, `revalidateContent` refreshes the pages whose content changed, and leaves the rest cached.

## Set up

```bash
npm i @usegraft/sdk-next @usegraft/core @usegraft/db
npm i -D @usegraft/cli
npx graft init      # adds graft.config.ts and a sample page
npx graft compile   # checks the content and builds the index
```

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Show a page

```ts
// lib/graft.ts
import { openStaticIndex } from "@usegraft/db";
import { createGraft } from "@usegraft/sdk-next";
import { collections } from "../graft.config";

export const graft = createGraft({
  index: await openStaticIndex(".graft/index.db"),
  collections,
});
```

```tsx
// app/[slug]/page.tsx
import { MdxBody } from "@usegraft/sdk-next";
import { notFound } from "next/navigation";
import { graft } from "../../lib/graft";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const page = await graft.getDocument("pages", slug);
  if (!page) notFound();

  return (
    <article>
      <h1>{page.data.title}</h1>
      <MdxBody source={page.body} />
    </article>
  );
}
```

Run `npx graft dev -- next dev` and open `/home`. Edit `content/pages/home.mdx`, refresh, and the change is there.

The body can use the components you pass in `components`, and it can't run code. Graft refuses `{expressions}`, `import` and `export` in content and removes unsafe link addresses, so a writer or an agent can add a page without being able to run anything on your server. If everyone who edits the content also has commit access, you can [turn that off](https://graft.page/docs/mdx-safety#allowing-full-mdx-for-content-you-trust).

## What it runs on

Next.js 15 and 16, with the App Router or the [Pages Router](https://graft.page/docs/next#use-the-pages-router), on React 18.2 or 19. Use 15.5.24, 16.3.3 or later, which have the fixes for the critical Next.js security advisories of 2026.

## Add forms and agents

When visitors need to send you data, or an agent needs to edit the live site, move to Postgres and serve both from the same app. The [guide](https://graft.page/docs/next#serve-functions-and-mcp-from-your-app) has the routes.

## Start a new site instead

One command makes a Next.js site with sample content and Studio, the browser editor, already set up:

```bash
npm create graft@latest my-site -- --framework next
```

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. Sign-in, file storage, MCP and the editor are separate, and the CLI stays a development dependency.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-next/CHANGELOG.md)
