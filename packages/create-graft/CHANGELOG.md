# create-graft

## 1.0.0-beta.14

### Patch Changes

- Updated dependencies [2fe8a9d]
- Updated dependencies [69880a7]
- Updated dependencies [2fe8a9d]
- Updated dependencies [de84bd0]
- Updated dependencies [2fe8a9d]
- Updated dependencies [2fe8a9d]
  - @usegraft/cli@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [d2ad2d0]
- Updated dependencies [af56d82]
- Updated dependencies [af56d82]
- Updated dependencies [59faf2b]
- Updated dependencies [af56d82]
- Updated dependencies [a9f7729]
- Updated dependencies [deadd65]
- Updated dependencies [af56d82]
- Updated dependencies [36b40b5]
- Updated dependencies [aefba3b]
- Updated dependencies [af56d82]
- Updated dependencies [2f0e352]
- Updated dependencies [af56d82]
  - @usegraft/cli@1.0.0-beta.13

## 1.0.0-beta.12

### Minor Changes

- 39a1415: `graft create` with no answers now makes a Next.js blog whose content is files in git, with no database: `--edit online` (or `--database new`) still makes or connects one, but it is no longer the default. A new site's `npm run dev` runs `graft dev --studio`, which serves Studio next to the site and recompiles as you edit, and the SQLite experimental warning no longer prints.

### Patch Changes

- Updated dependencies [e13de06]
- Updated dependencies [39a1415]
- Updated dependencies [0e4abdd]
- Updated dependencies [e13c210]
  - @usegraft/cli@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [1cff38d]
- Updated dependencies [b89d1fc]
- Updated dependencies [0ae9694]
- Updated dependencies [7125bf3]
- Updated dependencies [4b5d5b8]
  - @usegraft/cli@1.0.0-beta.11

## 1.0.0-beta.10

### Minor Changes

- 392bed7: `graft create --framework astro`, `react-router` and `tanstack-start` make the
  same site the other frameworks get: a home page, a page for each collection
  and each entry, and MDX bodies rendered with the adapter's `MdxContent`. They
  work with every template, on the static index or Postgres, and their `dev`
  script runs the site under `graft dev`. When the content is in files, a saved
  file shows on the next page load. When it is in the database, what Studio
  publishes shows.

  - Astro 7 needs Node.js 22.23.4 or newer, and React Router 8 needs 22.22.
  - The Astro site's `dev` script is `graft dev -- astro dev --ignore-lock`.
    Without `--ignore-lock`, Astro 7 moves its dev server to the background
    when an AI agent runs it, and `graft dev` stops with it.
  - The TanStack Start site reads through server functions, and `npm start`
    serves the build on Node with srvx.

  `--framework` also takes short names, in any case: `nextjs`, `svelte`, `rr`,
  `tanstack` and the rest. An unknown name is refused with every name and short
  name listed, and the question `graft create` asks takes them too. The flag,
  its help, the question and the CLI reference all read one list of frameworks.

### Patch Changes

- Updated dependencies [392bed7]
- Updated dependencies [10f8f67]
- Updated dependencies [37be385]
- Updated dependencies [152d293]
- Updated dependencies [2ef105b]
- Updated dependencies [9157090]
  - @usegraft/cli@1.0.0-beta.10

## 1.0.0-beta.9

### Patch Changes

- Updated dependencies [42213aa]
- Updated dependencies [9a17a95]
- Updated dependencies [1a627ef]
- Updated dependencies [42213aa]
- Updated dependencies [acb4a84]
- Updated dependencies [1deb1a7]
- Updated dependencies [42213aa]
  - @usegraft/cli@1.0.0-beta.9

## 1.0.0-beta.8

### Patch Changes

- Updated dependencies [b56d6b1]
- Updated dependencies [70321c7]
- Updated dependencies [c9868b0]
- Updated dependencies [9d26068]
- Updated dependencies [9571702]
- Updated dependencies [f1ed5d2]
  - @usegraft/cli@1.0.0-beta.8

## 1.0.0-beta.7

### Minor Changes

- 95ecc3e: A new site in one command, and a checklist that says what to do next.

  - `npm create graft` (the new `create-graft` package) runs `graft create`: it
    asks what kind of site (blog, docs, shop, portfolio or blank), how people
    will edit it (online in Studio, or as files in git) and which database to
    use, then writes the site with a Next.js app, installs it, migrates, loads
    the example content and compiles. Every question has a flag, and `--yes`
    takes the defaults, so an agent can run it with no prompts.
  - `--database new` makes a free Postgres with no account. It lasts 72 hours
    unless claimed: `graft db claim` prints the link, waits for the claim, and
    saves the new connection string to `.env`. Any Postgres 13 or newer works
    instead.
  - `graft doctor` and the MCP tool `setup_status` check the database and its
    version, the schema, a database waiting to be claimed, content, the index
    and Studio sign-in, and end with the one thing to do next.
  - A new site gets an `AGENTS.md`, and the docs serve a setup guide for agents
    at `/start.md`.

### Patch Changes

- Updated dependencies [c997e35]
- Updated dependencies [95ecc3e]
- Updated dependencies [a761a13]
- Updated dependencies [2d97fda]
- Updated dependencies [b086a62]
  - @usegraft/cli@1.0.0-beta.7
