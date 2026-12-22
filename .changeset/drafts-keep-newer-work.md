---
"@usegraft/db": patch
"@usegraft/compiler": patch
"@usegraft/studio": patch
"@usegraft/mcp": patch
"@usegraft/cli": patch
---

Drafts in the database and on GitHub no longer overwrite or drop work nobody saw:

- A draft started before a `graft push` or another publish is now marked as a conflict. Publishing it asks which version to keep. It used to replace the newer one without a word.
- Discarding a draft someone saved after you looked is refused, in Studio, over the API and with `discard_drafts`. Send `expected` with the versions you saw. Local Studio checks it too.
- A publish now indexes the exact draft that went live. A save at the same moment could put its text in the index instead.
- A proposal that was typed back to the live version is withdrawn, so a later publish no longer marks it published.
- Publishing part of a GitHub draft branch no longer leaves the published entries looking like unpublished drafts.
- Two actions on the same documents no longer deadlock, and saving a new entry while its draft is discarded no longer fails.
