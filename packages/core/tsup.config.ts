import { defineConfig } from "tsup";

/**
 * One entry per import path, named after the path: `@usegraft/core/db/static`
 * is `dist/db/static.js`. Code that two entries share goes in a chunk both
 * load, so `GraftError` and the peer store exist once however they are
 * imported.
 *
 * `@usegraft/core` itself loads none of the others. What needs Postgres,
 * Markdown or the filesystem is behind its own path, which is what keeps it
 * out of a browser bundle and out of a command that does not use it.
 */
export default defineConfig({
  entry: {
    index: "src/index.ts",
    formats: "src/formats.ts",
    contracts: "src/contracts/index.ts",
    client: "src/client/index.ts",
    "client/db": "src/client/db.ts",
    "content-api": "src/content-api/index.ts",
    db: "src/db/index.ts",
    "db/static": "src/db/static-entry.ts",
    mdx: "src/mdx/index.ts",
    "mdx/frontmatter": "src/mdx/frontmatter.ts",
    "mdx/light": "src/mdx/light.ts",
    "mdx/prepare": "src/mdx/prepare.ts",
    "mdx/tree": "src/mdx/tree.ts",
    compiler: "src/compiler/index.ts",
    "compiler/static": "src/compiler/static-entry.ts",
    "compiler/testing": "src/compiler/testing.ts",
    migrations: "src/migrations/index.ts",
    assets: "src/assets/index.ts",
    "assets/local": "src/assets/local.ts",
    auth: "src/auth/index.ts",
    "auth/scopes": "src/auth/scopes.ts",
  },
  format: ["esm"],
  dts: true,
  clean: true,
});
