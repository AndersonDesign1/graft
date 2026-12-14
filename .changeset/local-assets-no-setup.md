---
"@usegraft/assets": minor
"@usegraft/cli": minor
"@usegraft/mcp": minor
"@usegraft/studio": minor
"@usegraft/compiler": patch
---

Images work with no setup. With no `S3_*` variable set, `graft asset put`, `put_asset` on `graft mcp`, and Studio's Media save files in the site's `public/` folder (`static/` in SvelteKit, or `GRAFT_ASSETS_DIR`), and the site serves them at `/<key>`. Before, all three stopped with `ENV_VAR_MISSING` until a bucket was set up. Set all four `S3_*` variables to use a bucket as before; setting only some of them is still an error.

On your own machine, Studio's Media now lists and uploads the images and PDFs in that folder without a database. A hosted Studio that saves to GitHub or the database, and a remote MCP server, still need a bucket, because they have no folder that outlives a deploy.

`graft asset put` also returns the file's `url`, and its `path` when it was saved in the folder. The folder store is `createLocalStorage` and `assetStoreFor` in `@usegraft/assets/local`, kept out of the main entry so that one still runs wherever `fetch` does.
