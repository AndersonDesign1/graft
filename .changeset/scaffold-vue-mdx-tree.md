---
"@usegraft/cli": patch
"@usegraft/mdx-safety": patch
---

The Nuxt template renders each body with `<GraftMdx :tree>` from a tree that `prepareMdx` returns. The `@usegraft/mdx-safety` docs now list Next.js and Vue among the renderers of the shared tree.
