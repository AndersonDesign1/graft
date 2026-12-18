---
"@usegraft/contracts": minor
"@usegraft/studio": minor
"@usegraft/registry": patch
---

Select a component block in Studio's editor and its settings show in a small bar above it. A declaration in `graft/editor/<Component>.json` lists them under `settings`: a `choice` is a dropdown, a `px` size is a number box with common sizes, and `text` and `link` props open in a small panel under one button. Each change rewrites that one prop and leaves every other byte of the file as it was. A prop written as code (`size={big}`) shows as set by code and is changed with Edit source. A declaration that contradicts itself is skipped like any malformed one: a `px` size whose `min` is above its `max`, or whose default or common sizes fall outside them, or a `choice` whose default is not one of its options.

```json
{
  "component": "Callout",
  "settings": [
    {
      "kind": "choice",
      "prop": "type",
      "label": "Kind",
      "options": [
        { "value": "info", "label": "Note" },
        { "value": "warning", "label": "Warning" }
      ]
    },
    { "kind": "text", "prop": "title", "label": "Title" }
  ]
}
```

The Callout and FAQ declarations that `graft add` copies now list their settings. A project that added them earlier keeps its own copy, so add a `settings` list to it like the one above.
