<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/db

**Start with one SQLite file and no server. Add Postgres on the day your visitors start writing data.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/tiers) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

This package holds both of Graft's storage engines: the index your site reads, and the Postgres tables for everything your visitors send you.

| Engine   | Use it for                                              | What you run                                    |
| -------- | ------------------------------------------------------- | ----------------------------------------------- |
| Static   | Blogs, docs, portfolios and marketing sites             | Nothing. The index is a file, `.graft/index.db` |
| Postgres | Forms, comments, orders, approvals and preview branches | A Postgres database                             |

You read content with the same code on both.

## Install

```bash
npm i @usegraft/db
```

## Open the static index

```ts
import { openStaticIndex } from "@usegraft/db/static";

const index = await openStaticIndex(".graft/index.db");
```

Pass `index` to the `createGraft` of your [framework's package](https://graft.page/docs/sdk-reference). Run `graft compile` first, since that is what writes the file. The `/static` entry never loads the Postgres driver.

## Connect to Postgres

```ts
import { createDb } from "@usegraft/db";

const { db } = createDb(process.env.DATABASE_URL!);
```

`graft db migrate` creates the tables. `db` is a [Drizzle](https://orm.drizzle.team) client, so you can also query them yourself.

## Keep approvals out of your app's reach

Your deployed app should not be able to approve its own destructive actions. `graft harden` limits its database login, so Postgres itself refuses:

```bash
graft harden graft_runtime
```

Deploy with that login as `DATABASE_URL`, and keep the admin one for yourself. The [hardening guide](https://graft.page/docs/hardening) starts with creating the role.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This one comes with every package that reads content on a server. Add it to your own `package.json` when you import from it, as the examples here do.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/db/CHANGELOG.md) · [Report a vulnerability](https://github.com/AndersonDesign1/graft/blob/main/SECURITY.md)
