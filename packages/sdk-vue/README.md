<a href="https://graft.page"><img src="https://graft.page/brand/graft-app-icon.svg" alt="Graft CMS" width="48" height="48"></a>

# @usegraft/sdk-vue

**Show content from a CMS in a Vue app that runs in the browser, such as a live search box, a product list or a whole single-page app.**

You get composables that read from [Graft CMS](https://graft.page) and update when a route or a search changes. Graft is an open-source CMS that keeps your content in your own project, with a browser editor for your team. Your visitors only ever reach a read-only API, never your database.

[Documentation](https://graft.page/docs/vue) · [Start a new site](https://graft.page/docs/getting-started) · [All packages](https://github.com/AndersonDesign1/graft#packages)

## When to use it

Use it for a single-page app, or for a part of a page that loads after the rest. On Nuxt, use [`@usegraft/sdk-nuxt`](https://www.npmjs.com/package/@usegraft/sdk-nuxt) instead. It puts your content in the first paint and needs less setup.

It reads over HTTP from Graft's [content API](https://graft.page/docs/content-api), which `graft serve` runs for you.

## Install

```bash
npm i @usegraft/sdk-vue @usegraft/core
```

It needs Vue 3.5 or newer.

## Create the composables

```ts
// src/graft.ts
import { createGraft, createGraftComposables } from "@usegraft/sdk-vue";
import { collections } from "../graft.collections";

export const graft = createGraft({
  endpoint: "https://cms.example.com/api/content/v1",
  collections,
});

export const { useContent, useContentList, useContentSearch } = createGraftComposables(graft);
```

They are typed from your own schema, with no code generation. Move your collections out of `graft.config.ts` into `graft.collections.ts`, and import them from there in both places. The config also holds your server functions, which must not reach the browser.

If the API is on another domain, [allow your app's origin](https://graft.page/docs/content-api#read-it-from-a-browser) there. Each endpoint serves one branch, so a preview needs an endpoint of its own.

## Show a post and search the rest

```vue
<script setup lang="ts">
import { ref } from "vue";
import { useRoute } from "vue-router";
import { useContent, useContentSearch } from "./graft";

const route = useRoute();
const { data: post, loading, error } = useContent("posts", () => String(route.params.slug));

const query = ref("");
const { data: hits } = useContentSearch("posts", query);
</script>

<template>
  <input v-model="query" type="search" aria-label="Search posts" />
  <ul>
    <li v-for="hit in hits ?? []" :key="hit.slug">
      <RouterLink :to="`/posts/${hit.slug}`">{{ hit.data.title }}</RouterLink>
    </li>
  </ul>

  <p v-if="loading">Loading...</p>
  <p v-else-if="error">This post could not load.</p>
  <h1 v-else-if="post">{{ post.data.title }}</h1>
</template>
```

Pass a getter or a ref, and the read follows it when the route or the search box changes. Reads start once the component mounts, so a server-rendered page shows the loading text first.

## Render Markdown with your components

Your server prepares the body with `prepareMdx` from `@usegraft/sdk-vue/server`, and `MdxContent` renders it in the page. Nothing in the content is ever run as code. The [Vue guide](https://graft.page/docs/vue#render-mdx-with-vue-components) shows both halves.

## Where it fits

You need this one and [`@usegraft/core`](https://www.npmjs.com/package/@usegraft/core), where your schema comes from. Core has server code in it too, and none of that goes into the app your visitors download.

---

MIT licensed · [GitHub](https://github.com/AndersonDesign1/graft) · [Changelog](https://github.com/AndersonDesign1/graft/blob/main/packages/sdk-vue/CHANGELOG.md)
