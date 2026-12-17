---
"@usegraft/sdk-sveltekit": patch
---

`MdxContent` now lets an entry in `components` keyed by an HTML tag (`a`, `h1`, `img`) replace that element, as the React and Vue renderers do. Dropped tags such as `script` still never render.
