---
"@usegraft/studio": patch
"@usegraft/mcp": patch
---

Publishing a review in Studio now sends the draft versions the reviewer saw, and `publish_drafts` accepts an optional `expected` map of path to draft version. A draft that changed since is refused with CONTENT_CONFLICT and nothing is published. The inbox shows the error's message.
