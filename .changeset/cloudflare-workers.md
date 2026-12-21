---
"@usegraft/cli": minor
"@usegraft/db": minor
"@usegraft/studio": minor
---

Graft runs on a Cloudflare Worker, with Postgres reached through Hyperdrive. `createGraftWorker` from `@usegraft/cli/cloudflare` serves what `graft serve` serves: functions, MCP, the content API, `/healthz` and Studio. Each isolate applies Graft's pending schema migrations on its first request, and a Cron Trigger runs `content.mirror = { mode: "batch" }`. The project's content must live in the database. `deploy/cloudflare` is a template with a Deploy to Cloudflare button that asks only for a Postgres connection string and the Studio secret.

`@usegraft/db` adds `createHyperdriveDb`, a client with Hyperdrive's options that prepares the queries Drizzle sends unprepared, and `runBundledMigrations`, which applies the shipped migrations from data, for a runtime with no filesystem. `@usegraft/studio`'s `createStudioHandler` takes `readUiFile` to serve its screens from somewhere other than `dist/ui`.
