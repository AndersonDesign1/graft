# Graft on Cloudflare Workers

Studio, the content API and MCP on one Cloudflare Worker, with your Postgres
database reached through Hyperdrive. Content lives in the database, so a
publish in Studio is live straight away.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/AndersonDesign1/graft/tree/main/deploy/cloudflare)

## What you connect

| Thing                 | Where it comes from                                                                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Postgres database   | Any Postgres reachable over the internet: Neon, Supabase, Railway or your own. The button asks for its connection string and makes the Hyperdrive configuration from it |
| `GRAFT_STUDIO_SECRET` | Any long random string, such as the output of `openssl rand -hex 32`. It signs Studio's sessions                                                                        |
| The Workers Paid plan | Studio's password check takes more CPU time than the free plan's 10 ms a request                                                                                        |

The Worker creates Graft's tables on its first request, so the database can
be empty.

## Create the owner account

Studio asks its first visitor for a setup code that only you can see. Open the
Worker's logs in the Cloudflare dashboard, or run `npx wrangler tail`, then
open `https://<your-worker>/studio`. The first request logs this line:

```text
graft: Studio has no accounts yet. Open /studio and create the owner with setup code XVSVS-WM5BR.
```

You can also print it yourself: `GRAFT_STUDIO_SECRET=<your secret> npx graft studio setup-code`.

## Deploy by hand

```sh
npm install
npx wrangler hyperdrive create graft --caching-disabled --connection-string="postgres://user:password@host:5432/db"
# Put the id it prints in wrangler.jsonc, under "hyperdrive".
npx wrangler secret put GRAFT_STUDIO_SECRET
npx wrangler deploy
```

To run it on your machine, copy `.dev.vars.example` to `.dev.vars`, set
`localConnectionString` in `wrangler.jsonc` to a local Postgres, and run
`npx wrangler dev`.

## Change the collections

Edit `graft.config.ts` and deploy. Content keeps living in the database, so
`content` must stay `{ source: "database" }`: a Worker has no files to keep.

## Optional settings

| To                                             | Do this                                                                                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Upload images and files                        | Set the `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` and `S3_BUCKET` secrets to an R2 bucket's S3 API credentials                                         |
| Copy published content into GitHub             | Set `content.mirror = { mode: "batch" }` in `graft.config.ts`, the `GRAFT_GITHUB_*` secrets, and a Cron Trigger in `wrangler.jsonc`                          |
| Connect as a database role that cannot approve | Run `graft db migrate` and `graft harden` from your machine as the owner, point Hyperdrive at the runtime role, and pass `migrate: false` in `src/worker.ts` |
| Use your own domain                            | Add it to the Worker in the dashboard and set the `GRAFT_STUDIO_URL` variable to it, so invitation links use it                                              |
