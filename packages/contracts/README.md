<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/contracts

**The error codes and types that every Graft package shares.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content as Markdown in your own repository, or in your own Postgres database, and checks all of it against one TypeScript schema. Your team edits it in a browser, and AI agents edit it over MCP, where they can't delete a page without a person's approval.

[Documentation](https://graft.page/docs/errors) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

It comes with the other Graft packages, so you rarely install it yourself. Use it when you want to catch a Graft error in your own code.

## Errors that say what to do

Every error has a `code`, a `message` that says what happened, and a `fix` that gives the next step. A person can follow it, and so can an agent.

```ts
import { GraftError } from "@usegraft/contracts";
import { openStaticIndex } from "@usegraft/db/static";

try {
  await openStaticIndex(".graft/index.db");
} catch (error) {
  if (!(error instanceof GraftError)) throw error;
  console.error(`${error.code}: ${error.message}`);
  console.error(`Fix: ${error.fix}`);
}
```

The [error reference](https://graft.page/docs/errors) explains every code.

## Install

```bash
npm i @usegraft/contracts @usegraft/db   # db is only for the example above
```

## What else is in it

- **`ErrorCodes`**, the list of every code.
- **`CollectionDescriptor`, `FieldDescriptor` and `FunctionDescriptor`**, the shapes an agent gets when it asks what your schema looks like.
- **`ContentIndexReader`**, the interface to implement if you want to read content from somewhere new.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This is the one the others have in common, and the only library it needs is Zod.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/contracts/CHANGELOG.md)
