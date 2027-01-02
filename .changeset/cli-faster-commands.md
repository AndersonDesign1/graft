---
"@usegraft/cli": patch
"@usegraft/mcp": patch
---

Most commands run two to three times as fast. On a 58-page site, `graft content get` went from 507 ms to 178 ms, `graft check` from 345 ms to 168 ms and `graft content set` on ten documents from 12 s to 2 s. `graft dev` starts in a quarter of a second instead of two, and no longer parses every other document on each save: 98 ms instead of 1252 ms. The check for a newer Graft runs in the background, so no command waits for npm.
