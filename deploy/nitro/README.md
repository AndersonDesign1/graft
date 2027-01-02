# Graft on any host Nitro builds for

Studio, the content API and MCP as one Nitro 3 server. Build it for AWS
Lambda, Bun, Deno, Vercel, Netlify, Cloudflare, Azure or a plain Node server
by changing one flag. Content lives in your Postgres database, so a publish in
Studio is live straight away.

## Run it on your machine

You need Node.js 22.22 or newer and an empty Postgres database.

```sh
npm install
cp .env.example .env
# Fill in .env, then:
npm run dev
```

The server creates Graft's tables and logs a setup code. Open `/studio` and
use the code to create the owner account.

## Build it for a host

```sh
npx nitro build --preset aws-lambda
```

Set `DATABASE_URL` and `GRAFT_STUDIO_SECRET` in the host's environment
variables. Two hosts need more: Cloudflare reads the database from a
`HYPERDRIVE` binding instead of `DATABASE_URL`, and Azure needs
`npm install @azure/functions` before the build. The steps for each host are in
[Deploy with Nitro](https://graft.page/docs/deploy-nitro).

## Change the collections

Edit `graft.config.ts` and deploy. `content` must stay
`{ source: "database" }`: the built server has no files to keep.
