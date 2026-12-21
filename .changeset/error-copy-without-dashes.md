---
"@usegraft/auth": patch
"@usegraft/cli": patch
"@usegraft/compiler": patch
"@usegraft/content-api": patch
"@usegraft/content-migrations": patch
"@usegraft/core": patch
"@usegraft/db": patch
"@usegraft/mcp": patch
"@usegraft/mdx-safety": patch
"@usegraft/registry": patch
"@usegraft/studio": patch
---

Error messages and fixes no longer use em dashes. They use a period, a colon or a comma, so the schema error now reads `Update the frontmatter to satisfy the "posts" schema: publishedAt: …`. Error codes are unchanged; code that matched the exact wording of a message or fix needs the new text.
