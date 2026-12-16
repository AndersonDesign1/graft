---
"@usegraft/core": patch
---

**BREAKING:** A mutation with no `access` rule now also refuses a token whose listed scopes hold neither `content:write` nor `studio:write`. Anonymous callers were already refused, and a token that lists no scopes is unchanged. Give the function an `access` rule to accept other callers.
