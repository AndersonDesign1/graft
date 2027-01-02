---
"@usegraft/compiler": patch
"@usegraft/mdx-safety": patch
"@usegraft/auth": patch
---

`@usegraft/compiler/static` compiles and edits a static project without loading the MDX parser, network code or Postgres; the parser loads on the first body that needs a scan. `@usegraft/mdx-safety/light` and `@usegraft/auth/scopes` are the parts of those packages that need no parser and no token library. The root entries export everything they did.
