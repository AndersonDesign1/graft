# @usegraft/assets

## 1.0.0-beta.14

### Patch Changes

- @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Minor Changes

- af56d82: **BREAKING:** `presignPut` returns `{ url, headers }` instead of a URL. `headers` are exactly the headers signed into the link (`content-type`, and `if-none-match` unless you overwrite), and the upload must send them.

  ```ts
  // Before
  const url = await storage.presignPut("images/cover.png");
  await fetch(url, { method: "PUT", body });

  // After
  const { url, headers } = await storage.presignPut("images/cover.png");
  await fetch(url, { method: "PUT", headers, body });
  ```

### Patch Changes

- af56d82: **BREAKING:** The asset folder store now writes only raster images, PDF and video. It refuses SVG and any other type, because the site serves that folder from its own origin. Convert SVGs to PNG or WebP, or use a bucket store.
- af56d82: **BREAKING:** `put_asset` now takes the content type from the key's extension, as Studio does. It refuses a `contentType` that disagrees and a key with an extension Graft has no type for, and `overwrite: true` needs the `content:publish` scope. `@usegraft/assets` exports `resolveUploadType` and `assertCanOverwrite` for both.
- af56d82: `presignPut` now signs the content type from the key's extension and `If-None-Match: *` (pass `overwrite: true` to replace), and caps the link at 15 minutes (`MAX_PRESIGN_PUT_SECONDS`).
- af56d82: The S3 store now refuses keys with an empty, `.` or `..` part, a leading slash or a backslash.
- Updated dependencies [3d47947]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
  - @usegraft/contracts@1.0.0-beta.13

## 1.0.0-beta.12

### Patch Changes

- @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Minor Changes

- 1cff38d: `graft asset put` and `put_asset` upload videos with a video type and a cache header.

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

- 7125bf3: Images work with no setup. With no `S3_*` variable set, `graft asset put`, `put_asset` on `graft mcp`, and Studio's Media save files in the site's `public/` folder (`static/` in SvelteKit, or `GRAFT_ASSETS_DIR`), and the site serves them at `/<key>`. Before, all three stopped with `ENV_VAR_MISSING` until a bucket was set up. Set all four `S3_*` variables to use a bucket as before; setting only some of them is still an error.

  On your own machine, Studio's Media now lists and uploads the images and PDFs in that folder without a database. A hosted Studio that saves to GitHub or the database, and a remote MCP server, still need a bucket, because they have no folder that outlives a deploy.

  `graft asset put` also returns the file's `url`, and its `path` when it was saved in the folder. The folder store is `createLocalStorage` and `assetStoreFor` in `@usegraft/assets/local`, kept out of the main entry so that one still runs wherever `fetch` does.

### Patch Changes

- Updated dependencies [2637e34]
  - @usegraft/contracts@1.0.0-beta.11

## 1.0.0-beta.10

## 1.0.0-beta.9

## 1.0.0-beta.8

## 1.0.0-beta.7

## 1.0.0-beta.6

## 1.0.0-beta.5

## 1.0.0-beta.4

## 1.0.0-beta.3

### Minor Changes

- 56c0957: `graft asset put` refuses a key that already holds a file, like `put_asset`.

  The MCP `put_asset` tool has refused a taken key with `ASSET_EXISTS` unless the
  caller passed `overwrite: true`. The CLI did not check: it replaced whatever was
  stored under the key. The store keeps no version history, so the old file was
  gone, and every page pointing at the key showed the new one.

  The CLI now checks first and fails with the same `ASSET_EXISTS` error. Pass
  `--overwrite` to replace the file on purpose.

  Both also make the upload itself conditional. `Storage.put` from
  `@usegraft/assets` takes `{ ifAbsent: true }`, which sends
  `If-None-Match: *`, and throws `AssetKeyTakenError` when the store answers 412. So the store refuses a key that a concurrent upload took between the check
  and the write, or that a credential allowed to upload but not read cannot see.
  A store that ignores the header writes as before, behind the existence check.

  **Breaking:** a script that re-uploads to the same key now fails until it adds
  `--overwrite` or picks a new key.

## 1.0.0-beta.2

### Patch Changes

- 98ff4ba: Clear leftover CodeQL findings: no ReDoS regex on storage URLs, no exception text on `/healthz` or Studio asset-url failures, and `graft studio` only opens a validated loopback URL.

## 1.0.0-beta.1

### Patch Changes

- 52fc3e6: Install commands drop `@beta`. A plain install is now the right install.

  Every README said `npm i @usegraft/<pkg>@beta`, because `latest` pointed at
  `0.2.0` while the docs described `1.0.0-beta.x`. Writing the tag into 22 files
  treated the symptom. The defect was the dist-tag: `latest` is what a bare
  install resolves, and it resolved to somewhere nobody should land.

  `latest` now points at the prerelease across all 21 published packages, and the
  `0.x` line is deprecated, so the tag has nothing left to do. `install-tag.mjs`
  inverts with it — it strips tags instead of adding them, and CI fails if one
  comes back.

  The half a script cannot check is the registry. Publishing a prerelease while
  `latest` sits on something older reopens the original bug and nothing in the
  repo will notice. That property is kept by moving the tag at release, and it is
  written down in the script rather than assumed.

## 1.0.0-beta.0

## 0.2.0

### Minor Changes

- f423a6e: Every package ships a README, a description, keywords and a LICENSE.

  `0.1.1` published sixteen packages with no README and, for fourteen of them, no
  `description` either. On npm that renders as a blank page and an unsearchable
  listing: `description` is the line npm search shows, and without keywords the
  packages are findable only by exact name.

  Each README says what the package is, how to install it, and shows one real
  example using its actual exports. The security-relevant ones state their
  defaults plainly, because "MdxBody refuses executable MDX by default" is
  something a reader should not have to find in an ADR.

  `LICENSE` is now copied into each package. `files: ["dist"]` does not exclude
  `README.md` or `LICENSE` (npm always packs those), but a licence file only ships
  if it exists in the package directory, and the root one does not count.

## 0.1.1

## 0.1.0
