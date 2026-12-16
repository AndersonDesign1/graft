---
"@usegraft/cli": patch
---

**BREAKING:** `graft serve` and `graft studio` on a loopback address no longer treat a request that carries `Forwarded`, `X-Forwarded-For`, `X-Forwarded-Host`, `X-Forwarded-Proto` or `X-Real-IP` as local. Such a request must authenticate as on a network bind, and creating the Studio owner needs the setup code. A reverse proxy on the same host now needs a Studio secret and tokens.
