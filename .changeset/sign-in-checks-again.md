---
"@usegraft/db": patch
"@usegraft/studio": patch
---

**BREAKING:** `@usegraft/db` no longer exports `recordSignIn`, and `setPassword` needs the hash it replaces. This only affects code that calls them directly; Studio's sign-in works as before.

A password that changes while it is being checked is now handled safely:

- A password reset now ends every session made with the old password. A sign-in already being checked could still get one after the reset.
- A password change no longer overwrites a reset that landed while the current password was being checked.
- Wrong passwords are counted before they are checked, so many guesses sent at once stop at the limit. Each used to be checked before any was counted.
- Wrong guesses at the current password on the change-password form now count toward the same limit.

Call `countPasswordTry` before checking a password and `finishSignIn` after it, and pass `currentHash` to `setPassword`.
