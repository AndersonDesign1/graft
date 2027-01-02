<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/core

**Describe the content your website needs, such as a blog post with a title, a date and a cover image, and the rest of Graft CMS works from it.**

[Graft CMS](https://graft.page) is an open-source CMS that lives in your own project, and this description, called a schema, is a TypeScript file in it. Your pages get typed content from it, your team gets an editor with a form for each field, and AI agents learn what a valid page looks like before they write one.

[Documentation](https://graft.page/docs/schema) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Why you'd want it

- **Your content is typed.** Rename a field and every page that reads the old name fails the type check.
- **Everyone follows the same rules.** A file you write, a save in the editor and an edit from an agent all pass the same check.
- **The schema is code.** It lives in your repository, so you review a change to it like any other change.

## Install

```bash
npm i @usegraft/core
```

## Describe your content

```ts
// graft.config.ts
import { defineCollection, field } from "@usegraft/core";

export const index = "static";

const pages = defineCollection({
  name: "pages",
  description: "Marketing pages on the public site.",
  fields: {
    title: field.string({ maxLength: 120 }),
    tagline: field.string({ optional: true }),
    image: field.asset({ optional: true }),
  },
});

export const collections = { pages };
```

Each page is now a file in `content/pages/`. Run `graft compile` and Graft checks every one against these fields. The [schema guide](https://graft.page/docs/schema) lists every field type.

## Accept data from visitors

A typed function is how a contact form, a comment or an order gets in. You write the handler, and Graft checks the input, the access rule and the rate limit before it runs.

```ts
import { defineCollection, defineFunction, field, insertRecord } from "@usegraft/core";

const submissions = defineCollection({
  name: "submissions",
  authority: "db-authoritative", // rows in Postgres, not files
  fields: {
    email: field.email(),
    message: field.text({ maxLength: 2000 }),
  },
});

const submitContact = defineFunction({
  name: "submitContact",
  kind: "mutation",
  public: true, // visitors are not signed in
  rateLimit: { limit: 5, windowSeconds: 60 },
  input: submissions.fields,
  handler: async (ctx) => {
    const { id } = await insertRecord(ctx, submissions, ctx.input);
    return { id };
  },
});

export const collections = { submissions };
export const functions = { submitContact };
```

Your app or `graft serve` serves it at `POST /api/fn/submitContact`, and agents can call it over MCP. Functions need the [Postgres engine](https://graft.page/docs/tiers).

## Read your content from any project

Use the package for your framework first: [Next.js](https://www.npmjs.com/package/@usegraft/sdk-next), [Astro](https://www.npmjs.com/package/@usegraft/sdk-astro), [SvelteKit](https://www.npmjs.com/package/@usegraft/sdk-sveltekit), [Nuxt](https://www.npmjs.com/package/@usegraft/sdk-nuxt), [React Router](https://www.npmjs.com/package/@usegraft/sdk-react-router) or [TanStack Start](https://www.npmjs.com/package/@usegraft/sdk-tanstack-start). In a script, a plain Node.js server or anything else, read with the client in this package:

```ts
// read.ts
import { createClient } from "@usegraft/core/client";
import { openStaticIndex } from "@usegraft/core/db/static";
import { collections } from "./graft.config";

const graft = createClient({
  index: await openStaticIndex(".graft/index.db"), // written by graft compile
  collections,
});

const home = await graft.getDocument("pages", "home");
const pages = await graft.listDocuments("pages", { limit: 10 });
const hits = await graft.searchDocuments("pages", "git");

console.log(home?.data.title); // typed as string, with no code to generate
```

## Everything in this package

Each part has its own import path, so your app loads only the parts it imports.

| Import from                  | What it does                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@usegraft/core`             | Your schema and typed functions, as above                                                                                                                            |
| `@usegraft/core/client`      | Reads content in any JavaScript project, and names the cache tags to [refresh](https://graft.page/docs/sdk-reference#cache-tags)                                     |
| `@usegraft/core/db`          | Connects to [Postgres](https://graft.page/docs/tiers) and runs Graft's own table migrations. `/db/static` opens the SQLite index and never loads the Postgres driver |
| `@usegraft/core/auth`        | Finds out [who is calling](https://graft.page/docs/auth), using the sign-in provider you already have, and checks what they may do                                   |
| `@usegraft/core/assets`      | Stores [images, videos and files](https://graft.page/docs/assets) in your site's folder, or in a bucket such as Cloudflare R2 or Amazon S3                           |
| `@usegraft/core/content-api` | Serves content as [read-only JSON](https://graft.page/docs/content-api), for a mobile app, a browser app or a second website                                         |
| `@usegraft/core/mdx`         | Finds [code hidden in an MDX page](https://graft.page/docs/mdx-safety) before it runs. It works on its own, in any project that renders MDX                          |
| `@usegraft/core/migrations`  | Updates [every page at once](https://graft.page/docs/migrations) when you change your schema                                                                         |
| `@usegraft/core/compiler`    | Checks your files and builds the index. `graft compile` runs it for you, so import it only in a build tool                                                           |
| `@usegraft/core/contracts`   | The [error codes](https://graft.page/docs/errors) and shared types, for code that catches a Graft error or builds on Graft                                           |

Postgres uses [Drizzle](https://orm.drizzle.team). The framework packages bring it, so add `drizzle-orm` yourself only when you use Postgres without one.

## Where it fits

Every project uses this package. Add the one for your framework and, as a development dependency, the [CLI](https://www.npmjs.com/package/@usegraft/cli), which brings the editor and the MCP server. Most sites need nothing else.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
