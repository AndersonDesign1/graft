---
"@usegraft/db": patch
"@usegraft/mcp": patch
---

A Studio agent token is now identified by its own id, so two tokens with the same name no longer share history and approvals. A draft made through an issuer's token is keyed by the issuer and the subject, so it no longer shares a branch with a person of the same name. Entries recorded under the old `token:<name>` id keep it.
