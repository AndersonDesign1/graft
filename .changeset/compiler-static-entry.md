---
"@usegraft/core": patch
---

`@usegraft/core/compiler/static` compiles a static project without the Postgres client. It edits one too, and it loads the MDX parser only on the first body that needs a scan. `@usegraft/core/mdx/light` and `@usegraft/core/auth/scopes` are the parts of those two that need no parser and no token library. `@usegraft/core/compiler`, `/mdx` and `/auth` export everything they did.
