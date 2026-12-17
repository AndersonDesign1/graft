---
"@usegraft/sdk-next": patch
---

**BREAKING:** `prepareMdx` from `@usegraft/sdk-next` is now synchronous and returns a tree of plain data, and `MdxContent` from `@usegraft/sdk-next/mdx` takes it as `tree` instead of a compiled string as `code`. `MdxContent` evaluates nothing, so a page needs no `'unsafe-eval'` in its Content-Security-Policy. A body with `{expressions}`, `import`, `export` or spread attributes is now refused under every trust level, including `trust: "full"`. `MdxBody` in the App Router is unchanged.
