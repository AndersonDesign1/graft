---
"@usegraft/contracts": patch
"@usegraft/content-api": patch
"@usegraft/core": patch
---

Rate limits count an IPv6 caller by its /64 prefix. The content API limiter sweeps expired callers once per window and caps how many it tracks. A function call over its rate limit is now refused before input validation and the access rule run.
