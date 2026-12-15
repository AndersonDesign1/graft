# Graft on Render (container topology)

`render.yaml` at the repository root is a Render Blueprint. The
[Deploy to Render](https://render.com/deploy?repo=https://github.com/AndersonDesign1/graft)
button reads it and creates two things in the user's Render account:

- `graft-studio`, a web service built from `deploy/docker/Dockerfile`, running
  `graft serve` with Studio on (`GRAFT_STUDIO=1`) and the starter project in
  `deploy/starter`.
- `graft-db`, a Render Postgres database. Its connection string becomes the
  service's `DATABASE_URL`.

Render generates `GRAFT_STUDIO_SECRET`. The starter keeps its content in the
database (`content = { source: "database" }`), so no GitHub setup is needed.
`GRAFT_IMPORT_CONTENT=1` loads the starter's four example entries on the first
boot. Later boots import nothing that is already there, so edits and deletions
stay.

## After the deploy

1. Open the service's **Logs** and find the line
   `Studio has no accounts yet. Open /studio and create the owner with setup code …`.
2. Open `https://<service>.onrender.com/studio` and create the owner account
   with that code.
3. Invite everyone else from **Settings, People**.

## Free plan limits

- The web service stops after 15 minutes without traffic. The next request
  waits about a minute while it starts again.
- The free database has 1 GB and expires 30 days after it is created. Upgrade
  it before then, or Render deletes it and its content 14 days later.
- Uploads need a bucket. Set `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`
  and `S3_BUCKET` (R2 works) on the service.

## Use your own schema

The button deploys this repository as it is. To change the collections, fork
the repository, edit `deploy/starter/graft.config.ts`, and use the button
with your fork's URL in `repo=`.
