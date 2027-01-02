<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/compiler

**Checks every content file against your schema and builds the index your site reads.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/the-model) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

You probably want [`graft compile`](https://www.npmjs.com/package/@usegraft/cli), which runs this package for you. Install it on its own when you are writing a build tool.

## What it does for you

- **A bad page never ships.** A missing field, a wrong type, a duplicate slug or a broken reference stops the compile and names the file.
- **Content can't run code.** It refuses `{expressions}`, `import` and `export` in a body, and lists every file that has one.
- **Nothing lives only in the index.** It's a copy of your content, so you can delete it and build it again.

## Install

```bash
npm i @usegraft/compiler
```

## Build an index

```ts
import { compileStatic } from "@usegraft/compiler";
import { collections } from "./graft.config";

const { changes, gitSha } = await compileStatic({
  contentDir: "content",
  collections,
  indexPath: ".graft/index.db",
});

console.log(changes.added, changes.changed, changes.removed, gitSha);
```

That writes one SQLite file and needs no database. For Postgres, use `compile` and pass `db` in place of `indexPath`.

`changes` says which documents were added, changed or removed, so you can refresh only the pages that need it.

## Allow full MDX

If everyone who can edit the content also has commit access, pass `mdxTrust: "full"` in the options. `graft compile` reads it from `export const mdxTrust = "full"` in `graft.config.ts` instead. Your pages need the same setting to render it, as [MDX safety](https://graft.page/docs/mdx-safety#allowing-full-mdx-for-content-you-trust) shows.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This one comes with the CLI, Studio and the MCP server, so your pages don't need it.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/compiler/CHANGELOG.md)
