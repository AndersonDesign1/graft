---
"@usegraft/registry": patch
"@usegraft/cli": patch
"@usegraft/sdk-nuxt": patch
---

A primitive's collections are now in the browser. `comments` and `commerce` keep their collections in `graft/<name>.collections.ts`, which holds no functions, and their functions in `graft/<name>.ts`. `graft add`, `graft init`, `graft create` and `graft import-v0` also write `graft/index.collections.ts`, which merges only those collections files. A new Nuxt project's `graft.collections.ts` merges it with the site's own collections, so a client-side read of `comments` works. `graft.config.ts` still merges everything once. A project that already ran `graft add` keeps working on the server; see Owned primitives for moving its collection into the browser.
