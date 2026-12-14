---
"@usegraft/assets": minor
"@usegraft/cli": minor
"@usegraft/mcp": patch
---

`graft asset put` and `put_asset` upload videos with a video type and a cache header.

`contentTypeFor` from `@usegraft/assets` knew images and PDFs only, so an
`.mp4` or `.webm` went up as `application/octet-stream`, which Safari will not
play. It now types `.mp4`, `.m4v`, `.webm` and `.mov`.

Uploads also stored no `Cache-Control`, so a CDN in front of a public bucket
fell back to its own defaults. `Storage.put` takes `{ cacheControl }`, and the
new `cacheControlFor` picks `public, max-age=31536000, immutable` for a new key
and `public, max-age=300` for a replacement (`--overwrite`). The CLI's JSON
result includes `cacheControl`.

Signed read links (`url()` without `S3_PUBLIC_URL`, and `presignGet`) now sign
`response-cache-control=private, max-age=<expiry>`, so a shared cache cannot
keep serving a private file after its link expires, whatever the stored header
says.

Studio's upload route still takes images and PDFs only.

The `@usegraft/assets` README named the access key variables
`S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY`; the code reads `S3_ACCESS_KEY`
and `S3_SECRET_KEY`.
