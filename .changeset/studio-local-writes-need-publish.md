---
"@usegraft/studio": patch
---

**BREAKING:** On a Studio that saves to local files, saving, creating, duplicating, deleting and bulk-editing entries need the `studio:publish` scope, because each of those goes live at once. A contributor (`studio:write` only) is refused with `UNAUTHORIZED`; give them the editor role, or connect GitHub or a database so their changes wait for review.
