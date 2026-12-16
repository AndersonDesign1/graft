---
"@usegraft/assets": minor
---

**BREAKING:** `presignPut` returns `{ url, headers }` instead of a URL. `headers` are exactly the headers signed into the link (`content-type`, and `if-none-match` unless you overwrite), and the upload must send them.

```ts
// Before
const url = await storage.presignPut("images/cover.png");
await fetch(url, { method: "PUT", body });

// After
const { url, headers } = await storage.presignPut("images/cover.png");
await fetch(url, { method: "PUT", headers, body });
```
