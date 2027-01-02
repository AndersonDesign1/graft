<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/content-api

**Lets any app read your website's content over HTTP: a mobile app, a browser app or a second website.**

[Graft CMS](https://graft.page) is an open-source CMS that keeps your content in your own project, where a server-rendered site reads it directly. This package is for the apps that can't. It serves the same content as read-only JSON, and you can limit it to the collections you name.

[Documentation](https://graft.page/docs/content-api) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## When you need it

Most sites don't. A server-rendered site reads the index directly with its [framework package](https://graft.page/docs/sdk-reference). Use the content API when your code can't open the index, such as a React app that runs only in the browser.

It is read-only. Nobody can change content through it.

## Install

```bash
npm i @usegraft/content-api @usegraft/db
```

## Serve it

`graft serve` already serves it at `/api/content/v1`, with every collection in your config public. To choose which ones are public, serve it from your own app:

```ts
import { createContentApiHandler } from "@usegraft/content-api";
import { createDb, createDbIndexReader } from "@usegraft/db";

const { db } = createDb(process.env.DATABASE_URL!);

export const GET = createContentApiHandler({
  collections: ["pages", "posts"], // only these are public
  branch: "main",
  index: createDbIndexReader(db),
});
```

Anyone who can reach the URL can read the collections you list, so leave private ones out. A handler you mount yourself has no rate limit until you pass `rateLimit`.

## Read it

```bash
npm i @usegraft/content-api @usegraft/sdk-core
```

```ts
import { createContentApiReader } from "@usegraft/content-api";
import { createClient } from "@usegraft/sdk-core";
import { collections } from "./graft.collections";

const graft = createClient({
  index: createContentApiReader({ endpoint: "https://cms.example.com/api/content/v1" }),
  collections,
});

const page = await graft.getDocument("pages", "home");
```

First move your collections into `graft.collections.ts` and import them back into `graft.config.ts`, because the config also holds your server functions. You get the same typed documents as a direct read. In the browser, [`@usegraft/sdk-react`](https://www.npmjs.com/package/@usegraft/sdk-react) and [`@usegraft/sdk-vue`](https://www.npmjs.com/package/@usegraft/sdk-vue) do this for you.

## Where it fits

Graft is split into small packages, so your app installs only the parts it uses. This one comes with the React and Vue packages, and installs only Zod and Graft's shared error codes.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/content-api/CHANGELOG.md)
