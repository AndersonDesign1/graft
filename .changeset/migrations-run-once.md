---
"@usegraft/db": patch
"@usegraft/core": patch
"@usegraft/content-migrations": patch
"@usegraft/cli": patch
---

Migrations no longer change the same content twice or lose a change made meanwhile:

- A content migration now leaves a `migrations/<id>.applied` file. Commit it with the rewritten files. A second database, such as a preview, then records the migration without changing the files again. Migrations you already applied get theirs on the next `graft migrate --apply`.
- When the compile after a content migration fails, the files go back to what they were. They used to stay changed, and the next run changed them again.
- A data migration locks the rows it updates, so a change your app makes at the same moment is kept.
- `graft merge` runs data migrations the target got after the branch was created on the branch's rows before it moves them. They used to arrive in the old shape and stay that way. Rows that already have the new shape are left alone, and when a row could be either, the merge stops and `--unclear-rows migrate` or `--unclear-rows keep` decides. In code, that is `mixedShapes` on `runDataMigration`.
- Every way of applying Graft's own schema migrations waits for the others, so two servers starting on an empty database both start.
- A content migration takes turns with Studio and a local MCP server, so a save made while the files are rewritten is kept.
