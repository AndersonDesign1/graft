---
"@usegraft/cli": minor
"@usegraft/db": minor
"@usegraft/mcp": minor
"@usegraft/registry": minor
---

Run Graft as its own server on any host Nitro 3 builds for. That includes AWS Lambda, AWS Amplify, Bun, Deno, Node.js, Vercel, Netlify, Azure Static Web Apps and Cloudflare. Add the module to `nitro.config.ts`, beside `graft.config.ts`:

```ts
import { graft } from "@usegraft/cli/nitro";
import { defineConfig } from "nitro/config";

export default defineConfig({ modules: [graft({ studio: true })] });
```

`nitro build --preset aws-lambda` then builds the routes of `graft serve`, and Studio when `studio` is on. Content must live in the database (`content = { source: "database" }`), and the build stops with a fix when the project or the host cannot be served. See [Deploy with Nitro](https://graft.page/docs/deploy-nitro).

`list_registry` and `describe_item` now work on a Cloudflare Worker made with `@usegraft/cli/cloudflare`. Before, `list_registry` was empty and `describe_item` found no item, because a bundled server has no registry folder to read.

`createDb` takes pool settings (`max`, `idle_timeout`) as a second argument, and `createGraftMcpHandler` takes `registryItems`, the registry's items read ahead of time.
