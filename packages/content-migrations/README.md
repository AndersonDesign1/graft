<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/content-migrations

**Updates every page at once when you change what your content looks like, such as adding a required description to 200 posts.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as files in your own project, so when your schema changes, the old files have to catch up. You write one short script, Graft runs it on every file in the collection you name, and you review the result in Git like any other change.

[Documentation](https://graft.page/docs/migrations) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Why you'd want it

- **You see it before it counts.** The script rewrites your files, so the change is a diff you review and commit.
- **It's all or nothing.** Graft checks every rewritten file against the new schema first. If one fails, none are written.
- **It runs once.** Graft records each migration, so a second run skips it.

## Install

```bash
npm i @usegraft/content-migrations
```

## Write a migration

```ts
// migrations/0001-pages-description.ts
import { defineContentMigration } from "@usegraft/content-migrations";
import type { DocumentData } from "@usegraft/core";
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

Spread `doc.data` to keep the fields a page already has. A field you leave out of `data` is removed from the file, except `slug`, which Graft keeps.

## Run it

```bash
graft migrate           # list what would run
graft migrate --apply   # rewrite the files
```

`graft migrate` keeps its record in Postgres, so it needs `DATABASE_URL`. To change rows in the database instead of files, see [data migrations](https://graft.page/docs/migrations).

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This one comes with the CLI, which runs your migrations. Add it to your own `package.json` so your migration files can import it.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/content-migrations/CHANGELOG.md)
