---
"@usegraft/cli": patch
---

`graft serve` and `graft studio` on a loopback address, and the stdio `graft mcp`, still call deploy hooks on `localhost`. Bound anywhere else, they call only hooks at public addresses.
