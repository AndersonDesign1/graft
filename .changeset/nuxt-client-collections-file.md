---
"@usegraft/sdk-nuxt": patch
"@usegraft/cli": patch
---

**BREAKING:** The browser build of a Nuxt site reads its collections from `graft.collections.ts`, next to `graft.config.ts`, and fails with a fix if it would include `graft.config.ts`. Move your `defineCollection` calls into `graft.collections.ts`, export `collections`, and import them in `graft.config.ts`. `graft create` writes both files for a Nuxt site. This holds for a config at another path set by `graft.config` in nuxt.config.ts too. `graft dev` reloads the config when `graft.collections.ts` changes.
