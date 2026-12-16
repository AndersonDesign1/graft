---
"@usegraft/mdx-safety": patch
---

**BREAKING:** MDX bodies can no longer use `<meta>`, `<link>`, `<form>`, `<style>`, or the SVG elements `<animate>`, `<set>`, `<animateMotion>` and `<animateTransform>`. The checker and the tree renderers now read one shared list, exported as `BLOCKED_ELEMENTS`.
