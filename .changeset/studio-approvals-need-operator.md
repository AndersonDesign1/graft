---
"@usegraft/contracts": patch
"@usegraft/db": patch
"@usegraft/studio": patch
"@usegraft/mcp": patch
---

Deciding an approval with the runtime database login now answers `APPROVAL_NEEDS_OPERATOR`, with a fix naming `graft approve <id>` and the operator's database URL, instead of a Postgres permission error. `GET /approvals` reports `canDecide`, and Studio's inbox hides Approve and Deny and says how to decide when it is false. `canDecideApprovals` in `@usegraft/db` reads the privilege once per connection.
