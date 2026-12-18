---
"@usegraft/registry": patch
---

The `callout` and `faq` items' editor declarations now say what each block is, when to use it and how to fill it in. Studio's Add a block picker shows this for `callout`; `faq` has no snippet yet, so the picker does not list it. A project that added either item before keeps its own copy: copy `about`, `useFor` and `howTo` into its `graft/editor/*.json` to get them.
