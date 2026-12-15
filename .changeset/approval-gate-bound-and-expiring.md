---
"@usegraft/db": patch
"@usegraft/core": patch
---

**BREAKING:** a granted approval now expires after 24 hours and can only be spent by the caller that asked for it, on the branch it was asked on. Migration 0014 replaces `graft_consume_approval` with a five-argument version, so run `graft db migrate` before the new server starts.

Agent actors can no longer decide approvals, whatever scopes they hold. One caller can hold at most 20 pending requests, and `listPendingApprovals` takes `limit` and `offset`. `graft harden` now revokes every right on the Graft tables from the role before it grants, and the container entrypoint quotes the role name and password it passes to Postgres.
