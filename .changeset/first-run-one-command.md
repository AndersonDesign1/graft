---
"@usegraft/cli": minor
"create-graft": minor
"@usegraft/db": patch
---

`graft create` with no answers now makes a Next.js blog whose content is files in git, with no database: `--edit online` (or `--database new`) still makes or connects one, but it is no longer the default. A new site's `npm run dev` runs `graft dev --studio`, which serves Studio next to the site and recompiles as you edit, and the SQLite experimental warning no longer prints.
