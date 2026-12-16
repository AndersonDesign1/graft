---
"@usegraft/sdk-next": patch
"@usegraft/sdk-vue": patch
---

`MdxBody` and `MdxContent` give a compiled body its component map with no prototype, so a tag such as `<constructor.constructor />` reports a missing component instead of resolving to a built-in.
