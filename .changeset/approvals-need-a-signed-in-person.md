---
"@usegraft/studio": patch
"@usegraft/cli": patch
---

**BREAKING:** Studio refuses an approval decision from a request with no signed-in person, instead of recording it under a fixed identity. Sign in to Studio, or run `graft approve`, which trusts whoever holds the database credential.
