<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/db

**Where Graft CMS keeps what your website reads: one SQLite file for a content site, or Postgres when visitors send you data.**

[Graft CMS](https://graft.page) is an open-source CMS that lives in your own project. Start with the file: it's built from your Markdown and deploys with your site, so there's no database to run. When you add a contact form, comments or orders, move to Postgres, and the code that reads your content stays the same.

[Documentation](https://graft.page/docs/tiers) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Which one you need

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
