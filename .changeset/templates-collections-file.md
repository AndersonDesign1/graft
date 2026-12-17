---
"@usegraft/cli": patch
---

A new Next.js, SvelteKit, Astro, React Router or TanStack Start site keeps its collections in `graft.collections.ts`, as a new Nuxt site does, and its pages import them from there. `graft.config.ts` imports that file and merges the primitives, and only the server module that reads the content imports `graft.config.ts`. A SvelteKit, React Router or TanStack Start page no longer pulls the config, and every function, into the browser bundle. The AGENTS.md written into a new site says where the collections are.
