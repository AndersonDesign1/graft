---
"@usegraft/studio": patch
"@usegraft/compiler": patch
---

**BREAKING:** A deploy hook is refused when its host resolves to a private, loopback, link-local, unique-local, shared (CGNAT) or unspecified address, at save and again at delivery. A hook on `localhost` over http is accepted only when Studio itself runs on this machine with no sign-in; `deployHookUrlProblem` and `fireDeployHooks` take an `allowLoopback` option, and `deployHookHostProblem` is new.
