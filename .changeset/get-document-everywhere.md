---
"@usegraft/sdk-next": minor
"@usegraft/sdk-astro": minor
"@usegraft/sdk-nitro": minor
"@usegraft/sdk-nuxt": minor
"@usegraft/sdk-react-router": minor
"@usegraft/sdk-react": minor
"@usegraft/sdk-sveltekit": minor
"@usegraft/sdk-tanstack-start": minor
"@usegraft/sdk-vue": minor
"@usegraft/cli": minor
---

Every framework package now reads one document with `getDocument`, the same
name `@usegraft/sdk-core` uses. Before, the framework packages called it
`getContent`, so a reader met two names for one read.

```ts
const page = await graft.getDocument("pages", slug);
```

`getDocument` takes the same arguments and returns the same type `getContent`
did. In `@usegraft/sdk-next` it is request-deduped: the same collection, slug
and branch read twice in one server render reads the index once, as
`getContent` did. The other packages read on every call, as before.

`getContent` still works. It is now a deprecated alias of `getDocument`, so
editors strike it through, and it is removed in 1.0. The sites `graft create`
makes, the READMEs and the docs use `getDocument`.
