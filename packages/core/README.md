<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/core

**Describe the content your website needs, such as a blog post with a title, a date and a cover image, and the rest of Graft CMS works from it.**

[Graft CMS](https://graft.page) is an open-source CMS that lives in your own project, and this description, called a schema, is a TypeScript file in it. Your pages get typed content from it, your team gets an editor with a form for each field, and AI agents learn what a valid page looks like before they write one. Core also reads, stores and protects that content, so most sites need only this, the package for their framework and the CLI.

[Documentation](https://graft.page/docs/schema) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Why you'd want it

- **Your content is typed.** Rename a field and every page that reads the old name fails the type check.
- **Everyone follows the same rules.** A file you write, a save in the editor and an edit from an agent all pass the same check.
- **The schema is code.** It lives in your repository, so you review a change to it like any other change.

## Add it to your project

```bash
npx @usegraft/cli@latest init   # installs Graft, then adds graft.config.ts and a sample page
npx graft compile               # checks the content and builds the index
```

`init` finds your framework and installs its package too. You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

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

## Read your content

If your framework has its own package, read with that one: [Next.js](https://www.npmjs.com/package/@usegraft/sdk-next), [Astro](https://www.npmjs.com/package/@usegraft/sdk-astro), [SvelteKit](https://www.npmjs.com/package/@usegraft/sdk-sveltekit), [Nuxt](https://www.npmjs.com/package/@usegraft/sdk-nuxt), [React Router](https://www.npmjs.com/package/@usegraft/sdk-react-router), [TanStack Start](https://www.npmjs.com/package/@usegraft/sdk-tanstack-start), [Nitro](https://www.npmjs.com/package/@usegraft/sdk-nitro), [React](https://www.npmjs.com/package/@usegraft/sdk-react) and [Vue](https://www.npmjs.com/package/@usegraft/sdk-vue). Anywhere else, such as a script or a plain Node.js server, read with core:

```ts
// read.ts
import { createClient } from "@usegraft/core/client";
import { openStaticIndex } from "@usegraft/core/static";
import { collections } from "./graft.config";

const graft = createClient({
  index: await openStaticIndex(".graft/index.db"),
  collections,
});

const home = await graft.getDocument("pages", "home");
const pages = await graft.listDocuments("pages", { limit: 10 });
const hits = await graft.searchDocuments("pages", "git");

console.log(home?.data.title); // "Hello, Graft", typed as string
console.log(pages.length, hits.length);
```

The types come straight from your schema, so there is no code to generate. Search is built in.

## Use only the parts you need

Core is one install, and each part has its own import path. A part you don't import never loads in your app.

| Import from                  | Use it to                                                 | Guide                                              |
| ---------------------------- | --------------------------------------------------------- | -------------------------------------------------- |
| `@usegraft/core`             | Describe your content and write typed functions           | [Schema](https://graft.page/docs/schema)           |
| `@usegraft/core/static`      | Open the index file, with no database                     | [Engines](https://graft.page/docs/tiers)           |
| `@usegraft/core/client`      | Read content from any JavaScript project                  | [Reading](https://graft.page/docs/sdk-reference)   |
| `@usegraft/core/db`          | Connect to Postgres                                       | [Engines](https://graft.page/docs/tiers)           |
| `@usegraft/core/assets`      | Store images, videos and files                            | [Assets](https://graft.page/docs/assets)           |
| `@usegraft/core/auth`        | Decide who can change content, using the sign-in you have | [Auth](https://graft.page/docs/auth)               |
| `@usegraft/core/content-api` | Send content to other apps as read-only JSON              | [Content API](https://graft.page/docs/content-api) |
| `@usegraft/core/migrations`  | Update every file when your schema changes                | [Migrations](https://graft.page/docs/migrations)   |
| `@usegraft/core/mdx`         | Check MDX from other people for code                      | [MDX safety](https://graft.page/docs/mdx-safety)   |
| `@usegraft/core/compiler`    | Check content and build the index from your own tool      | [The model](https://graft.page/docs/the-model)     |
| `@usegraft/core/contracts`   | Catch a Graft error and read its fix                      | [Errors](https://graft.page/docs/errors)           |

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

## Move to Postgres

Blogs, docs and portfolios run from the index file. Add Postgres when visitors send you data, or when you want approvals and preview branches:

```ts
// lib/db.ts
import { createDb } from "@usegraft/core/db";

export const { db } = createDb(process.env.DATABASE_URL!);
```

Run `npx graft db migrate` to create the tables. If you don't use a framework package, run `npm i drizzle-orm` first. `db` is a [Drizzle](https://orm.drizzle.team) client, so you can query your own tables with it too.

## Add images and files

`npx graft asset put hero.jpg` saves a file in your site's public folder, and Studio does the same when your team adds an image. Set the `S3_` variables and new files go to your own bucket, such as Cloudflare R2:

```ts
import { createStorage } from "@usegraft/core/assets";

const storage = createStorage(); // reads the S3_ variables

const src = await storage.url("assets/hero.jpg");
```

## Decide who can change content

Keep the login provider you have. Core checks its tokens, and a person or an agent can write only with a permission you gave them:

```ts
// lib/actor.ts
import { createActorResolver } from "@usegraft/core/auth";

export const actor = createActorResolver({
  issuers: [
    {
      issuer: "https://your-tenant.auth0.com/",
      audience: "https://api.example.com", // only tokens made for this app
    },
  ],
});
```

Pass `actor` wherever you serve functions or MCP. The [auth guide](https://graft.page/docs/auth) covers Better Auth and protecting a single function.

## Send content to other apps

A mobile app or a second website can read the same content over HTTP. This serves two collections as read-only JSON, and nobody can change content through it. Anyone who can reach the address can read what you list, so leave private collections out:

```ts
import { createContentApiHandler } from "@usegraft/core/content-api";
import { createDbIndexReader } from "@usegraft/core/db";
import { db } from "./lib/db";

export const GET = createContentApiHandler({
  collections: ["pages", "posts"], // only these are public
  branch: "main",
  index: createDbIndexReader(db),
});
```

## Change your schema later

When you add a required field, old files have to catch up. Write the change once, and `npx graft migrate --apply` runs it on every file in the collection:

```ts
// migrations/0001-pages-description.ts
import type { DocumentData } from "@usegraft/core";
import { defineContentMigration } from "@usegraft/core/migrations";
import { pages } from "../graft.config";

export default defineContentMigration({
  collection: pages,
  description: "Fill in description from tagline",
  transform: (doc) => ({
    data: {
      ...(doc.data as Omit<DocumentData<typeof pages>, "description">),
      description: String(doc.data.tagline ?? ""),
    },
  }),
});
```

If one file fails the new schema, none are written. The change is a diff you review in Git, and `graft migrate` needs `DATABASE_URL` set, because it keeps a record of what has run.

## Check MDX from other people

MDX can hold code, and a normal renderer runs it on your server. Graft refuses that code by default, and you can use the same check in any project:

```ts
import { findExecutableMdx } from "@usegraft/core/mdx";

console.log(findExecutableMdx("Hello {process.env.SECRET}"));
// [{ kind: "expression", line: 1, snippet: "process.env.SECRET" }]
```

It looks for code. It is not a general HTML sanitizer, so if complete strangers write your content, put a sanitizer in front of it as well.

## Act on an error

Every Graft error has a `code`, a `message` that says what happened, and usually a `fix` that gives the next step. A person can follow it, and so can an agent.

```ts
import { GraftError } from "@usegraft/core/contracts";
import { openStaticIndex } from "@usegraft/core/static";

try {
  await openStaticIndex(".graft/index.db");
} catch (error) {
  if (!(error instanceof GraftError)) throw error;
  console.error(`${error.code}: ${error.message}`);
  if (error.fix) console.error(`Fix: ${error.fix}`);
}
```

## Where it fits

A Graft site needs three packages: this one, the one for your framework, and [`@usegraft/cli`](https://www.npmjs.com/package/@usegraft/cli). The database driver and the Markdown parser come with core, and each loads only when you use the part that needs it.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
