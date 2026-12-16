---
"@usegraft/assets": patch
---

`presignPut` now signs the content type from the key's extension and `If-None-Match: *` (pass `overwrite: true` to replace), and caps the link at 15 minutes (`MAX_PRESIGN_PUT_SECONDS`).
