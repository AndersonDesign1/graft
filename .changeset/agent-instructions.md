---
"@usegraft/contracts": minor
"@usegraft/core": minor
"@usegraft/mcp": minor
---

A collection can tell agents how to write in it. Set `agentInstructions` on `defineCollection` (up to 4000 characters, longer throws `CONFIG_INVALID`) and it appears in `describe_schema`, `list_collections`, the schema resource, and the `author-document` and `revise-document` prompts. Collections without it return exactly what they did before.
