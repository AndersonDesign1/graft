# Graft on Railway (container topology)

Railway builds the repo's Dockerfile and runs it as a service; Postgres is a
Railway plugin (or Neon); assets go to R2 (Railway has no S3-compatible
store).

## One-click template (the maintainer publishes it once)

A "Deploy on Railway" button opens a template, and a template lives in a
Railway account, not in this repository. Railway's `railway.json` cannot
describe it: config as code is deprecated and stops being read on
2027-01-01. So the template is made once, by hand, in Railway's template
composer (Workspace, Templates, New Template):

1. Add a **GitHub repo** service from `AndersonDesign1/graft`, branch `main`.
   Name it `graft-studio`.
2. Add a **Postgres** database. Name it `Postgres`.
3. Give `graft-studio` these variables:

   | Variable                  | Value                                |
   | ------------------------- | ------------------------------------ |
   | `RAILWAY_DOCKERFILE_PATH` | `deploy/docker/Dockerfile`           |
   | `GRAFT_MODE`              | `serve`                              |
   | `GRAFT_PROJECT_DIR`       | `/opt/graft/deploy/starter`          |
   | `GRAFT_IMPORT_CONTENT`    | `1`                                  |
   | `GRAFT_STUDIO`            | `1`                                  |
   | `GRAFT_STUDIO_SECRET`     | `${{secret(48)}}`                    |
   | `DATABASE_URL`            | `${{Postgres.DATABASE_URL}}`         |
   | `PORT`                    | `3903`                               |
   | `GRAFT_STUDIO_URL`        | `https://${{RAILWAY_PUBLIC_DOMAIN}}` |

4. In `graft-studio`'s settings, turn on **Public networking** (HTTP, port 3903) and set the healthcheck path to `/healthz`.
5. Publish the template and copy its URL, `https://railway.com/deploy/<code>`.
6. Put the button in `examples/docs-site/content/docs/one-click-deploy.mdx`,
   under "Deploy on Railway", in place of the manual steps there. This is the
   button, with `RAILWAY_TEMPLATE_URL` as the only placeholder for the URL:

   ```md
   [![Deploy on Railway](https://railway.com/button.svg)](RAILWAY_TEMPLATE_URL)
   ```

   Then change the Railway row of the table on that page to "The button".

Deploy from the template once yourself before putting the button live: open
`/studio`, find the setup code in the deploy logs, create the owner, edit and
publish an entry.

Without the template, a user gets the same result by hand: new project, the
two services above, the same variables, except `GRAFT_STUDIO_SECRET`, which
they set to the output of `openssl rand -base64 48` (`${{secret()}}` is a
template function).

## 1. Service

- New service → deploy from your repo (a fork of this workspace with your
  project baked at `/project`, or the example as-is).
- Set the Dockerfile path: `deploy/docker/Dockerfile`.
- Railway injects `PORT`; `graft serve` honors it — no config needed.

## 2. Database

Add the Railway Postgres plugin (or use Neon) and run the schema migrations
once from your machine with the plugin's connection string:

```sh
DATABASE_URL=<railway-postgres-url> pnpm --filter @usegraft/core/db db:migrate
```

## 3. Environment

```sh
GRAFT_MODE=serve                 # no embedded Postgres/MinIO in the dyno
DATABASE_URL=<runtime-role-url>  # see the credential recipe in deploy/README.md
S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
S3_ACCESS_KEY=…
S3_SECRET_KEY=…
S3_BUCKET=graft-assets
S3_PUBLIC_URL=https://assets.example.com   # optional: stable public asset URLs
GRAFT_ENSURE_BUCKET=0            # R2 buckets are managed in Cloudflare
GRAFT_DEV_TOKEN=…                # or GRAFT_TRUSTED_ISSUERS=https://your-idp
```

Anonymous MCP callers are refused by default; the container never opts in.

## 4. Harden (recommended)

Follow the credential recipe in [`deploy/README.md`](./README.md): create
`graft_runtime` against the Railway/Neon database, `graft harden graft_runtime`
as the operator, and set the service's `DATABASE_URL` to the runtime role's
URL. Approvals then require a human with the operator credential —
`graft approvals` / `graft approve <id>` from your machine.

## 5. Verify

```sh
curl https://<service>.up.railway.app/healthz
curl -X POST https://<service>.up.railway.app/api/fn/<name> \
  -H "content-type: application/json" -H "authorization: Bearer $TOKEN" -d "{}"
```

Content updates: edit MDX → commit → Railway redeploys → the boot compile
projects the new tree. (The audit log records the serving git SHA per
invocation.)
