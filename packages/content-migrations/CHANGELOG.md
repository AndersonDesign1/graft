# @usegraft/content-migrations

## 1.0.0-beta.14

### Patch Changes

- 69880a7: Error messages and fixes no longer use em dashes. They use a period, a colon or a comma, so the schema error now reads `Update the frontmatter to satisfy the "posts" schema: publishedAt: …`. Error codes are unchanged; code that matched the exact wording of a message or fix needs the new text.
- 2fe8a9d: Migrations no longer change the same content twice or lose a change made meanwhile:

  - A content migration now leaves a `migrations/<id>.applied` file. Commit it with the rewritten files. A second database, such as a preview, then records the migration without changing the files again. Migrations you already applied get theirs on the next `graft migrate --apply`.
  - When the compile after a content migration fails, the files go back to what they were. They used to stay changed, and the next run changed them again.
  - A data migration locks the rows it updates, so a change your app makes at the same moment is kept.
  - `graft merge` runs data migrations the target got after the branch was created on the branch's rows before it moves them. They used to arrive in the old shape and stay that way. Rows that already have the new shape are left alone, and when a row could be either, the merge stops and `--unclear-rows migrate` or `--unclear-rows keep` decides. In code, that is `mixedShapes` on `runDataMigration`.
  - Every way of applying Graft's own schema migrations waits for the others, so two servers starting on an empty database both start.
  - A content migration takes turns with Studio and a local MCP server, so a save made while the files are rewritten is kept.

- Updated dependencies [69880a7]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
  - @usegraft/core@1.0.0-beta.14
  - @usegraft/mdx-safety@1.0.0-beta.14
  - @usegraft/contracts@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [3d47947]
- Updated dependencies [59faf2b]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [2be6994]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [36b40b5]
- Updated dependencies [af56d82]
- Updated dependencies [89388ec]
- Updated dependencies [25c9683]
  - @usegraft/core@1.0.0-beta.13
  - @usegraft/contracts@1.0.0-beta.13
  - @usegraft/mdx-safety@1.0.0-beta.13

## 1.0.0-beta.12

### Patch Changes

- Updated dependencies [35f9046]
- Updated dependencies [e13c210]
  - @usegraft/mdx-safety@1.0.0-beta.12
  - @usegraft/core@1.0.0-beta.12
  - @usegraft/contracts@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [2637e34]
- Updated dependencies [b89d1fc]
  - @usegraft/contracts@1.0.0-beta.11
  - @usegraft/core@1.0.0-beta.11
  - @usegraft/mdx-safety@1.0.0-beta.11

## 1.0.0-beta.10

### Patch Changes

- Updated dependencies [392bed7]
- Updated dependencies [2ef105b]
- Updated dependencies [08bb519]
  - @usegraft/mdx-safety@1.0.0-beta.10
  - @usegraft/contracts@1.0.0-beta.10
  - @usegraft/core@1.0.0-beta.10

## 1.0.0-beta.9

### Patch Changes

- Updated dependencies [9a17a95]
- Updated dependencies [42213aa]
- Updated dependencies [acb4a84]
- Updated dependencies [42213aa]
- Updated dependencies [3374aab]
  - @usegraft/contracts@1.0.0-beta.9
  - @usegraft/core@1.0.0-beta.9
  - @usegraft/mdx-safety@1.0.0-beta.9

## 1.0.0-beta.8

### Patch Changes

- 70321c7: **BREAKING:** frontmatter is read as YAML or JSON only. gray-matter runs a `---js` frontmatter block through `eval`, so a contributor's Studio save, an agent's `write_content`, or a pull request built by `graft compile` could run code on the machine reading it. Every read now goes through `readFrontmatter` from the new `@usegraft/mdx-safety/frontmatter` entry, which refuses any other language with `INPUT_VALIDATION_FAILED` before parsing, whatever `mdxTrust` is. A lint rule stops gray-matter being imported anywhere else.

  **BREAKING:** `POST /api/studio/v1/changes/commit` and `POST /api/studio/v1/compilations/:id/revert` need `studio:publish`. They asked for `studio:write`, so a contributor could commit to the checkout, or roll it back, around the check Studio's Commit button makes.

  Also fixed:

  - `graft studio` with `GRAFT_DEV_TOKEN` gives the operator every admin scope, as its documentation says. Since contributors were stopped from committing locally, the token's missing `studio:publish` stopped the operator committing too.
  - Without a database, a media upload or delete is refused before the bucket is touched. Both used to change the bucket, then answer `NEEDS_DATABASE`.

- Updated dependencies [70321c7]
  - @usegraft/mdx-safety@1.0.0-beta.8
  - @usegraft/core@1.0.0-beta.8
  - @usegraft/contracts@1.0.0-beta.8

## 1.0.0-beta.7

### Patch Changes

- Updated dependencies [c997e35]
  - @usegraft/contracts@1.0.0-beta.7
  - @usegraft/core@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- Updated dependencies [2386e74]
  - @usegraft/core@1.0.0-beta.6
  - @usegraft/contracts@1.0.0-beta.6

## 1.0.0-beta.5

### Patch Changes

- Updated dependencies [ab7cca3]
- Updated dependencies [ab7cca3]
  - @usegraft/contracts@1.0.0-beta.5
  - @usegraft/core@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- Updated dependencies [4831a77]
  - @usegraft/contracts@1.0.0-beta.4
  - @usegraft/core@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- Updated dependencies [f92b97c]
  - @usegraft/contracts@1.0.0-beta.3
  - @usegraft/core@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- @usegraft/contracts@1.0.0-beta.2
- @usegraft/core@1.0.0-beta.2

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

- Updated dependencies [27b8468]
- Updated dependencies [52fc3e6]
  - @usegraft/contracts@1.0.0-beta.1
  - @usegraft/core@1.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

- Updated dependencies [2561b47]
- Updated dependencies [15568eb]
- Updated dependencies [655e4d1]
- Updated dependencies [e2829b4]
- Updated dependencies [a442299]
  - @usegraft/core@1.0.0-beta.0
  - @usegraft/contracts@1.0.0-beta.0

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

### Patch Changes

- Updated dependencies [61b9ac4]
- Updated dependencies [e0d4eda]
- Updated dependencies [f423a6e]
- Updated dependencies [ed103a8]
- Updated dependencies [301c817]
- Updated dependencies [d6cbc3d]
  - @usegraft/contracts@0.2.0
  - @usegraft/core@0.2.0

## 0.1.1

### Patch Changes

- @usegraft/contracts@0.1.1
- @usegraft/core@0.1.1

## 0.1.0

### Patch Changes

- Updated dependencies [8d8eda0]
  - @usegraft/core@0.1.0
  - @usegraft/contracts@0.1.0
