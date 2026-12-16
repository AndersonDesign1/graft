---
"@usegraft/studio": patch
---

Sign-in only returns to a path on this Studio, and refuses control characters and backslashes in it. Password sign-in also pauses for a client address after 20 wrong passwords, and a locked account answers exactly like a wrong password. GitHub sign-in that falls back to repository access no longer admits someone whose account in People was disabled, under any of their verified emails.
