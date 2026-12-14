---
"@usegraft/mdx-safety": minor
---

New `markdownToMdx(source)` turns Markdown into MDX that the checker accepts. It escapes braces and `<` that MDX would read as code, removes HTML comments, and leaves code blocks alone. A body that already passes is returned unchanged. The result lists anything that still fails.
