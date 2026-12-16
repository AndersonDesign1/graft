---
"@usegraft/compiler": patch
"@usegraft/studio": patch
"@usegraft/mcp": patch
---

A publish can now name a reviewed deletion, with `null` in `expected`, and is refused with `CONTENT_CONFLICT` when the draft has content by then. The GitHub store checks `expected` against the draft it publishes, retries included, and commits nothing when it differs. Every Studio publish button sends the draft versions it showed.
