---
"@usegraft/contracts": patch
"@usegraft/studio": patch
"@usegraft/cli": patch
---

Studio's wrong-password limit no longer counts a loopback or private address as one visitor, so a reverse proxy in front of `graft serve` does not pause sign-in for everyone. `graft serve` reads `GRAFT_TRUSTED_PROXY_HOPS` and passes it to Studio sign-in, the functions handler and the content API, so each visitor behind your proxies gets their own limit. `@usegraft/contracts` exports `isPrivateAddress`.
