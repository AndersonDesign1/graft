---
"@usegraft/cli": patch
---

`graft approve` now says how each kind of caller retries: the `approval` argument over MCP, `--approval <id>` on the CLI, or the `x-graft-approval` header over HTTP. It used to name only the header, which an agent over MCP cannot send.
