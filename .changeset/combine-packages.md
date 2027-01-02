---
"@usegraft/core": minor
"@usegraft/mcp": minor
"@usegraft/cli": minor
"@usegraft/assets": patch
"@usegraft/auth": patch
"@usegraft/compiler": patch
"@usegraft/content-api": patch
"@usegraft/content-migrations": patch
"@usegraft/contracts": patch
"@usegraft/db": patch
"@usegraft/mdx-safety": patch
"@usegraft/registry": patch
"@usegraft/sdk-core": patch
---

Graft is now 15 packages instead of 25, and a project installs three. They are `@usegraft/core`, the package for your framework, and the CLI.

- **Ten packages moved.** `@usegraft/db`, `auth`, `assets`, `content-api`, `content-migrations`, `mdx-safety`, `compiler`, `contracts` and `sdk-core` are now import paths of `@usegraft/core`, and `registry` is `@usegraft/mcp/registry`. The functions and types are the same.
- **The old names still work.** This is their last version, and each one forwards to its new home. [Upgrading](https://graft.page/docs/upgrading) has the table of old and new imports.
- **`drizzle-orm` is an optional peer of `@usegraft/core`.** The framework packages, the CLI and the MCP server bring it. Add it yourself only when you connect to Postgres without them.
