---
"@usegraft/assets": patch
"@usegraft/mcp": patch
"@usegraft/studio": patch
---

**BREAKING:** `put_asset` now takes the content type from the key's extension, as Studio does. It refuses a `contentType` that disagrees and a key with an extension Graft has no type for, and `overwrite: true` needs the `content:publish` scope. `@usegraft/assets` exports `resolveUploadType` and `assertCanOverwrite` for both.
