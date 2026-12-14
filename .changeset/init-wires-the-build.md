---
"@usegraft/cli": patch
"@usegraft/compiler": patch
---

`graft init` in an app that already has a `.gitignore` and a `build` script now adds `.graft/` to the `.gitignore` and puts `graft compile &&` in front of the build. Before, it skipped an existing `.gitignore`, so the index was not ignored, and a plain `next build` shipped the last index it found, leaving out any file that failed the schema. Both changes apply only to the static index, and init lists them.

A date that fails a schema now says what to write. An unquoted YAML date, which YAML reads as a date rather than text, gets "put it in quotes" with the exact value; a string that is not a timestamp gets an example of one.

`graft doctor` and `graft studio` no longer say that Studio needs Postgres in a static project. Studio edits files without one; its media library, approvals, branches and accounts need a database.
