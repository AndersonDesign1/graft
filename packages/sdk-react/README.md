<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-react

**Show content from a CMS in a React app that runs in the browser, such as a live search box, a product list or a whole single-page app.**

You get hooks that read from [Graft CMS](https://graft.page) and tell you when the content is loading or has failed. Graft is an open-source CMS that keeps your content in your own project, with a browser editor for your team. Your visitors only ever reach a read-only API, never your database.

[Documentation](https://graft.page/docs/react) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## When to use it

Use it for a single-page app, or for a part of a page that loads after the rest, such as a search box. If your framework renders on a server, read there instead with the package for [Next.js](https://www.npmjs.com/package/@usegraft/sdk-next), [React Router](https://www.npmjs.com/package/@usegraft/sdk-react-router) or [TanStack Start](https://www.npmjs.com/package/@usegraft/sdk-tanstack-start).

It reads over HTTP from Graft's [content API](https://graft.page/docs/content-api), which `graft serve` runs for you.

## Install

```bash
npm i @usegraft/sdk-react @usegraft/core
```

It works with React 18 and 19.

## Create the hooks

```ts
// src/graft.ts
import { createGraft, createGraftHooks } from "@usegraft/sdk-react";
import { collections } from "../graft.collections";

export const graft = createGraft({
  endpoint: "https://cms.example.com/api/content/v1",
  collections,
});

export const { useContent, useContentList, useContentSearch } = createGraftHooks(graft);
```

The hooks are typed from your own schema, with no code generation. Move your collections out of `graft.config.ts` into `graft.collections.ts`, and import them from there in both places. The config also holds your server functions, which must not reach the browser.

If the API is on another domain, [allow your app's origin](https://graft.page/docs/content-api#read-it-from-a-browser) there. Each endpoint serves one branch, so a preview needs an endpoint of its own.

## Add a search box

```tsx
// src/search-box.tsx
import { useState } from "react";
import { useContentSearch } from "./graft";

export function SearchBox() {
  const [query, setQuery] = useState("");
  const { data: hits, loading, error } = useContentSearch("posts", query, { limit: 10 });

  return (
    <div>
      <input
        type="search"
        aria-label="Search posts"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {loading && <p>Searching...</p>}
      {error && <p>Search failed. Try again.</p>}
      <ul>
        {hits?.map((hit) => (
          <li key={hit.slug}>
            <a href={`/posts/${hit.slug}`}>{hit.data.title}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}
```

`useContent("posts", slug)` reads one document and `useContentList("posts")` reads many. Each one returns `data`, `error`, `loading` and `refresh`.

## Use it with TanStack Query or SWR

The hooks don't cache. If you want caching or retries, call the client from the library you already use:

```ts
useQuery({
  queryKey: ["posts", slug],
  queryFn: () => graft.getDocument("posts", slug),
});
```

## Where it fits

You need this one and [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), where your schema comes from. Core has server code in it too, and none of that goes into the app your visitors download.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-react/CHANGELOG.md)
