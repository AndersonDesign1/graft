---
"@usegraft/db": patch
"@usegraft/compiler": patch
"@usegraft/cli": patch
---

`graft pull`, `graft push` and `graft mirror` keep files, Git and the database in step when someone publishes meanwhile:

- `graft pull` writes the same version it records. It could record an older one, and the next `graft push` would then undo the newer publish.
- `graft push` checks references and updates the index in the same step that makes the files live. A file that points at a deleted document is refused, instead of going live and failing afterwards.
- The mirror commits the version it records, and looks again when it finishes. A publish that landed while another mirror was running used to wait for the next publish.
