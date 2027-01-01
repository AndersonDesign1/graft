# The Nitro module

`@usegraft/cli/nitro` builds the routes of `graft serve` for other hosts: AWS
Lambda, Bun, Deno, Vercel, Netlify, Azure, Cloudflare and plain Node.js.

## Sub-features

- `nitro.build`: `nitro build --preset <host>` bundles `graft.config.ts`, the
  routes and, with `studio: true`, Studio's screens.
- `nitro.refuse`: the build stops with a `GraftError` on Nitro 2, a preset
  that builds files only, `netlify-edge`, `stormkit`, content kept in git, and
  a batch mirror on a function host.
- `nitro.serve`: every route answers as under `graft serve`, including
  `list_registry`, Studio's fonts and its `x-frame-options` header.
- `nitro.pause`: a function host replaces its database connections after 20
  idle seconds, so a paused process does not answer from a dead one.

## How to get to it (user POV)

`nitro.config.ts` beside `graft.config.ts`, with `modules: [graft()]`. See
`deploy/nitro` and `/docs/deploy-nitro`.

## Driving it

Preconditions: the CLI and Studio are built, Node.js is 22.22 or newer, and
`pg.sh up <dir>` runs a throwaway Postgres.

- **Every host.** In `packages/cli/compat/nitro`, run
  `$O --db "$(cat <dir>/url)" pnpm smoke`. It prints `✓ <preset>` for each.
  Name presets to run fewer: `pnpm smoke aws-lambda bun`. Bun and Deno are
  skipped, with a line saying so, when they are not on `PATH`.
- **A refusal.** `npx nitro build --preset stormkit` in the same folder exits 1
  and prints the `GraftError`.
- **A pause.** Serve the `aws-lambda` build with
  `node serve-output.mjs aws-lambda <port>`, send a request, `kill -STOP` the
  process, end its connections with `pg_terminate_backend`, wait 21 seconds,
  then `kill -CONT`. The next request answers `200`.
- **Development.** `npx nitro dev` with `DATABASE_URL` set serves the same
  routes.
