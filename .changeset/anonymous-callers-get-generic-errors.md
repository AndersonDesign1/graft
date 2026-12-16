---
"@usegraft/content-api": patch
"@usegraft/core": patch
"@usegraft/sdk-nuxt": patch
---

Unexpected failures in a function, the content API or the engine start now answer callers with an error code and a generic message. The detail goes to the server log, and a function failure names its correlation id.
