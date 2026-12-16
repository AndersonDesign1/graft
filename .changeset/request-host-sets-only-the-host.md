---
"@usegraft/sdk-nitro": patch
---

The Host header now only sets the host of the request URL. A value that is not a host or host:port is treated as missing, so it can no longer change the path or query a Graft handler sees.
