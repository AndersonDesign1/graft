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

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This is the one that every project uses. It installs two others: Zod, and Graft's shared error codes.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/core/CHANGELOG.md)
