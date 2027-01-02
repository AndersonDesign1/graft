<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-core

**Read your website's content from any JavaScript project: a script, a plain Node.js server, or a framework that has no Graft package of its own.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database. This is the part that reads it, and every Graft framework package is built on it. Fetch one page, list many or search them all, starting from one file and no database.

[Documentation](https://graft.page/docs/sdk-reference) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Is there a package for your framework?

Use that one first. Each is built on this package and adds what the framework needs.

| Framework      | Package                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------- |
| Next.js        | [`@usegraft/sdk-next`](https://www.npmjs.com/package/@usegraft/sdk-next)                     |
| Astro          | [`@usegraft/sdk-astro`](https://www.npmjs.com/package/@usegraft/sdk-astro)                   |
| SvelteKit      | [`@usegraft/sdk-sveltekit`](https://www.npmjs.com/package/@usegraft/sdk-sveltekit)           |
| Nuxt           | [`@usegraft/sdk-nuxt`](https://www.npmjs.com/package/@usegraft/sdk-nuxt)                     |
| React Router   | [`@usegraft/sdk-react-router`](https://www.npmjs.com/package/@usegraft/sdk-react-router)     |
| TanStack Start | [`@usegraft/sdk-tanstack-start`](https://www.npmjs.com/package/@usegraft/sdk-tanstack-start) |
| Nitro          | [`@usegraft/sdk-nitro`](https://www.npmjs.com/package/@usegraft/sdk-nitro)                   |
| React          | [`@usegraft/sdk-react`](https://www.npmjs.com/package/@usegraft/sdk-react)                   |
| Vue            | [`@usegraft/sdk-vue`](https://www.npmjs.com/package/@usegraft/sdk-vue)                       |

Use this one for a script, a plain Node.js server, or a framework that isn't listed.

## Set up

```bash
npm i @usegraft/sdk-core @usegraft/core @usegraft/db
npm i -D @usegraft/cli
npx graft init      # adds graft.config.ts and a sample page
npx graft compile   # checks the content and builds the index
```

You need Node.js 22.16 or newer. You don't need a database: the index is one SQLite file, built from your content.

## Read your content

```ts
// read.ts
import { openStaticIndex } from "@usegraft/db/static";
import { createClient } from "@usegraft/sdk-core";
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

The types come straight from your schema, so there is no code to generate. Full-text search is built in.

## Read from somewhere else

The reads stay the same. Only the client changes:

- **Postgres:** make `db` with `createDb(process.env.DATABASE_URL!)` from `@usegraft/db`, then use `createDbClient({ db, collections })` from `@usegraft/sdk-core/db`.
- **Another server:** install [`@usegraft/content-api`](https://www.npmjs.com/package/@usegraft/content-api), and pass its `createContentApiReader({ endpoint })` as `index`.

## Refresh only what changed

`tagsFor` names the cache tags a page depends on, and `tagsForChanges` names the ones to clear after a compile. One edited page clears that page and the lists it appears in, and nothing else.

```ts
import { tagsFor, tagsForChanges } from "@usegraft/sdk-core";

const pageTags = tagsFor("main", "pages", "home"); // set these when you cache the page
const staleTags = tagsForChanges("main", {
  added: [],
  changed: ["pages/home"],
  removed: [],
  unchanged: 11,
}); // clear these
```

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This is the smallest way to read content, and the database driver is an optional extra that comes with `@usegraft/db`.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-core/CHANGELOG.md)
