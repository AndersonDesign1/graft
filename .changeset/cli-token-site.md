---
"@usegraft/cli": patch
---

**BREAKING:** `GRAFT_TOKEN` is now sent only to the site `GRAFT_URL` names. With `--remote` and no `GRAFT_URL`, the CLI uses the token saved for the default site.
