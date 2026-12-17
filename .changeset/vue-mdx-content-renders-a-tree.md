---
"@usegraft/sdk-vue": patch
"@usegraft/sdk-nuxt": patch
---

**BREAKING:** `prepareMdx` from `@usegraft/sdk-vue/server` (and the one Nuxt auto-imports) is now synchronous and returns a tree of plain data, and `MdxContent` (`<GraftMdx>` in Nuxt) takes it as `tree` instead of a compiled string as `code`. `MdxContent` evaluates nothing, so a page needs no `'unsafe-eval'` in its Content-Security-Policy. A body with `{expressions}`, `import`, `export` or spread attributes is now refused under every trust level, including `trust: "full"`. `@usegraft/sdk-vue` no longer depends on `@mdx-js/mdx` or `remark-gfm`.
