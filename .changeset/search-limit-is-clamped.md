---
"@usegraft/contracts": patch
"@usegraft/db": patch
"@usegraft/core": patch
---

Full-text search clamps its row cap to `MAX_RECORD_LIMIT`, the same ceiling `listRecords` uses. The constant now lives in `@usegraft/contracts` and `@usegraft/core` still exports it.
