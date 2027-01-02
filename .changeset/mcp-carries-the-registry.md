---
"@usegraft/mcp": patch
"@usegraft/cli": patch
"@usegraft/sdk-next": patch
---

The MCP server finds what `graft add` offers on every host, with no bundler setting. The items are built into it, so `list_registry` and `describe_item` no longer read files from disk, and the `registryItems` option is gone. `withGraft` has no externals to set any more: it returns your Next.js config as you wrote it, and still warns about a release with known security advisories.
