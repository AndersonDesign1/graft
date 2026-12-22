---
"@usegraft/compiler": patch
"@usegraft/db": patch
"@usegraft/studio": patch
"@usegraft/mcp": patch
---

Studio on your machine and a local MCP server no longer undo each other's work:

- Saves, deletes and discards are checked and written one at a time, also when `graft studio` and `graft mcp` run as two programs. Deleting an entry while another save started to point at it used to pass both checks.
- `write_content` refuses to replace a file that changed while it was being checked, with `CONTENT_CONFLICT`.
- Two commits made at the same moment are both kept, and a commit made in a terminal meanwhile isn't undone.
- Reverting to an earlier commit also removes the entries added after it.
- The index always ends up with the newest version of a file, however many saves are being indexed.
