---
"@usegraft/studio": patch
---

The pending approvals list shows each request's input only to a caller who can decide approvals. Studio answers every request with `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`.
