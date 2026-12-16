---
"@usegraft/mdx-safety": patch
"@usegraft/sdk-next": patch
"@usegraft/sdk-vue": patch
---

**BREAKING:** under restricted trust, `style` attributes are dropped from rendered MDX, on HTML elements and components alike. Full trust keeps them.
