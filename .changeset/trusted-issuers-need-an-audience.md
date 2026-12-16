---
"@usegraft/auth": patch
"@usegraft/cli": patch
"@usegraft/sdk-nuxt": patch
---

**BREAKING:** Trusted issuers now need an audience. With `GRAFT_TRUSTED_ISSUERS` (or `NUXT_GRAFT_TRUSTED_ISSUERS`) set and no `GRAFT_TRUSTED_AUDIENCE` or `GRAFT_MCP_PUBLIC_URL`, `graft serve` refuses to start and the Nuxt routes refuse to build their resolver. A plain `http://` issuer is refused unless the host is `localhost` or `127.0.0.1`.
