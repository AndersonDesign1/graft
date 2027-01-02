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

`nitro.config.ts` beside `graft.config.ts`, with
`modules: [graft({ studio: true })]`. Without `studio: true` there is no Studio.
See `deploy/nitro` and `/docs/deploy-nitro`.

## Driving it

Preconditions: `REPO` and `O` from the skill's Launch step, the CLI and Studio
are built, and Node.js is 22.22 or newer. Start a throwaway Postgres and go to
the app:

```sh
PG=$(mktemp -d)
$REPO/.agents/skills/graft-verify/scripts/pg.sh up "$PG"
cd $REPO/packages/cli/compat/nitro
```

- **Every host.** `$O --db "$(cat "$PG/url")" pnpm smoke` prints `✓ <preset>`
  for each. Name presets to run fewer: `pnpm smoke aws-lambda bun`.
- **A refusal.** `$O npx nitro build --preset stormkit` exits 1 and prints the
  `GraftError`.
- **A pause.** Serve the `aws-lambda` build with
  `$O --db "$(cat "$PG/url")" node serve-output.mjs aws-lambda 4010`, send a
  request, `kill -STOP` the `node` process, end its connections with
  `pg_terminate_backend`, wait 21 seconds, then `kill -CONT`. The next request
  answers `200`.
- **Development.** `$O --db "$(cat "$PG/url")" npx nitro dev` serves the same
  routes.

Stop Postgres and remove its data:

```sh
$REPO/.agents/skills/graft-verify/scripts/pg.sh down "$PG" &&
  rm -rf "$(cat "$PG/datadir")" "$PG"
```

## Gotchas

- Never run the server without `$O`: it creates tables in whatever
  `DATABASE_URL` the session holds.
- A run with no presets named skips a host whose program (`bun`, `deno`,
  `wrangler`) is not on `PATH`, and says so. A preset you name must run.
- `smoke.mjs` calls `nitro` and `wrangler` by name, so start it with
  `pnpm smoke`, not `node smoke.mjs`.
- Cloudflare reads the database from a `HYPERDRIVE` binding, not
  `DATABASE_URL`. The smoke sets both.
