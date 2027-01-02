<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/registry

**Add comments, a product catalog or SEO fields as code you own.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/owned-primitives) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## Add a feature

You use this package through the CLI:

```bash
npm i -D @usegraft/cli
npx graft add faq
```

That copies the source into your project. From then on it's yours: change it, or delete it. No update from us will overwrite your version.

## What you can add

| Name            | What you get                                                              |
| --------------- | ------------------------------------------------------------------------- |
| `comments`      | Comments that wait for your approval, with functions to post and moderate |
| `commerce`      | A product catalog in files, and orders in Postgres                        |
| `seo`           | Title, description and social image fields for any collection             |
| `hero`          | A page opening with a large heading and a button                          |
| `faq`           | A list of questions and answers                                           |
| `callout`       | A box for a note, a warning or a tip                                      |
| `picture`       | An image with a width and a caption                                       |
| `button`        | A link that looks like a button                                           |
| `scoped-access` | Permission names for your functions, kept in one place                    |

`comments` and `commerce` store data from your visitors, so they need Postgres. The blocks are React components.

## Use it from code

```bash
npm i @usegraft/registry
```

```ts
import { applyPlan, listItems, planAdd } from "@usegraft/registry";

console.log(listItems().map((item) => item.name));

const plan = planAdd(["faq"], { targetDir: process.cwd() });
console.log(plan.files.map((file) => file.relPath)); // what it would write

applyPlan(plan);
```

`applyPlan` stops if it would replace a file you changed, unless you pass `{ overwrite: true }`. Agents can browse the same list over MCP with `list_registry`.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This one comes with the CLI. The code it copies into your project doesn't depend on it.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/registry/CHANGELOG.md)
