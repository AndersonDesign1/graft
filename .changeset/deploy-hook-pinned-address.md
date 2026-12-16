---
"@usegraft/compiler": patch
---

A deploy hook now connects to the address that was checked. When a hook fires, its host is resolved once, every address is checked, and the call goes to one of them with the hook's own Host header and TLS server name. A redirect from a hook is no longer followed; its 3xx status is recorded as the answer.
