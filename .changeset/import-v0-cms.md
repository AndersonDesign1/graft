---
"@usegraft/cli": minor
---

New command: `graft import v0-cms` turns a v0 CMS project into a Graft project. It reads `v0-cms.config.ts` and `.v0-cms/`, writes `graft.config.ts` with a collection for each v0 collection, and writes each entry as MDX in `content/`. It renames entries whose names are not kebab-case slugs and updates references to them, fills in v0 defaults, and escapes Markdown that MDX would read as code. It lists any document that will not compile, and exits with code 1 if there is one. `--dry-run` writes nothing. The v0 files are left in place.
