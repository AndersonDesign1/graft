---
"@usegraft/core": patch
"@usegraft/db": patch
"@usegraft/mcp": patch
"@usegraft/cli": patch
---

Graft recovers from a failure that used to stick:

- The functions handler and the MCP server connect again after a failed first connection. Every later request used to fail until the process restarted.
- `graft compile` works after an earlier run was killed. It used to fail with `table meta already exists` when the process id was the same, as it often is in a container.
- `graft dev --studio` restarts Studio for a config saved while Studio was starting, and for one that needed a content fix before it compiled.
- A Neon branch can't get a child while it is being dropped, which used to leave a branch listed whose database was gone. Creating a branch from one that was just dropped says so with `BRANCH_NOT_FOUND`.
