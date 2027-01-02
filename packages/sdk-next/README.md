<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-next

**Add a CMS to your Next.js app and keep what you chose Next.js for: pages that arrive with their content already in the HTML, ready for search engines and quick to cache.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, so your pages read it directly instead of calling another company's API. It works with both the App Router and the Pages Router. Your team edits in a browser, and AI agents edit over MCP.

[Documentation](https://graft.page/docs/next) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## What you get

- **Both routers.** Read content in Server Components on the App Router, or in `getStaticProps` and `getServerSideProps` on the Pages Router.
- **Content in the HTML.** Pages render on the server or at build time, so search engines and visitors get the words straight away.
- **One read per document.** On the App Router, a layout and a page that ask for the same page share one read.
- **Markdown with your components.** `MdxBody` renders on the server and sends no MDX parser to the browser.
- **Refresh only what changed.** On Postgres, Graft can refresh the pages whose content changed and leave the rest cached.
- **Types from your schema.** A misspelled field is an error when you build, and not a blank space on your site.

## Set up

```bash
npx @usegraft/cli@latest init   # installs Graft, then adds graft.config.ts and a sample page
npx graft compile               # checks the content and builds the index
```

`init` adds three packages: `@usegraft/sdk-next`, `@usegraft/core` and, as a development dependency, `@usegraft/cli`. It also connects coding agents such as Claude Code, Cursor and Codex to your content.

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Show a page

```ts
// lib/graft.ts
import { openStaticIndex } from "@usegraft/core/static";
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

On the Pages Router, keep `lib/graft.ts` and read the page in `getStaticProps`:

```tsx
// pages/[slug].tsx
import { prepareMdx, type MdxTree } from "@usegraft/sdk-next";
import { MdxContent } from "@usegraft/sdk-next/mdx";
import type { GetStaticPaths, GetStaticProps } from "next";
import { graft } from "../lib/graft";

type Props = { title: string; body: MdxTree };

export const getStaticPaths: GetStaticPaths = async () => {
  const pages = await graft.listContent("pages");
  return { paths: pages.map(({ slug }) => ({ params: { slug } })), fallback: "blocking" };
};

export const getStaticProps: GetStaticProps<Props, { slug: string }> = async ({ params }) => {
  const page = await graft.getDocument("pages", params?.slug ?? "");
  if (!page) return { notFound: true };
  return { props: { title: page.data.title, body: prepareMdx(page.body) } };
};

export default function Page({ title, body }: Props) {
  return (
    <article>
      <h1>{title}</h1>
      <MdxContent tree={body} />
    </article>
  );
}
```

Run `npx graft dev -- next dev` and open `/home`. Edit `content/pages/home.mdx`, refresh, and the change is there.

The body can use the components you pass in `components`, and it can't run code. By default, Graft refuses `{expressions}`, `import` and `export` in content, and removes unsafe addresses such as `javascript:` while keeping the text around them. So a writer or an agent can add a page without being able to run anything on your server. If everyone who edits the content also has commit access, you can [turn that off](https://graft.page/docs/mdx-safety#allowing-full-mdx-for-content-you-trust).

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

A Graft site needs three packages: this one, [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core) and [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli). The editor and the MCP server come with the CLI, which is a development dependency, so neither goes into your built site.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-next/CHANGELOG.md)
