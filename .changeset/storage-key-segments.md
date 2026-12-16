---
"@usegraft/assets": patch
---

The S3 store now refuses keys with an empty, `.` or `..` part, a leading slash or a backslash.
