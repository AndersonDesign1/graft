---
"@usegraft/sdk-next": patch
"@usegraft/mdx-safety": patch
"@usegraft/sdk-react": patch
---

`MdxBody` now renders a body under any trust other than `"full"` from a tree of plain data (`prepareMdx` and `MdxContent`), so a restricted body is never compiled or run on the server. Only `trust: "full"` compiles and runs the body. Rendered markup is unchanged. To keep that, `prepareMdx` now drops the paragraph around JSX written alone on a line, writes table cell alignment as `text-align`, and marks elements written as JSX so a component map's entry for a tag (such as `a`) replaces only the elements Markdown makes. `MdxContent` in `@usegraft/sdk-react` and `@usegraft/sdk-next/mdx` follows that, and now also applies a `wrapper` entry around the body and resolves a namespaced name such as `UI.Card` through nested entries, as compiled MDX does.
