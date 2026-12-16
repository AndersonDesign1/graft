---
"@usegraft/contracts": patch
"@usegraft/db": patch
"@usegraft/studio": patch
"@usegraft/mcp": patch
---

Deciding an approval with the runtime database login now answers `APPROVAL_NEEDS_OPERATOR`, with a fix naming `graft approve <id>` and the operator's database URL, instead of a Postgres permission error. `GET /approvals` reports `cannotDecide`: why this caller cannot decide here (the database login, no sign-in, or a role without `approvals:decide`), or `null` when they can. Studio's inbox shows Approve and Deny only on `null`, and otherwise one line on how the request gets decided. `canDecideApprovals` in `@usegraft/db` reads the privilege once per connection.
