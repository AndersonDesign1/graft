import { defineConfig } from "tsup";

export default defineConfig([
  {
    entry: ["src/index.ts"],
    format: ["esm"],
    // Everything but the cloudflare entry, which the second build owns and
    // may already have written: the two builds run at once.
    clean: ["**/*", "!cloudflare/**"],
    dts: false,
    // Commands are `await import()`ed so `--help`/`--version`/usage errors never
    // pay for the database driver; splitting keeps those imports lazy in dist.
    splitting: true,
    banner: { js: "#!/usr/bin/env node" },
  },
  {
    // `@usegraft/cli/cloudflare`: a library entry with types and no shebang,
    // in its own folder so nothing it loads shares a chunk with the CLI's
    // commands, which reach for jiti, child processes and the filesystem.
    entry: { cloudflare: "src/cloudflare.ts" },
    outDir: "dist/cloudflare",
    format: ["esm"],
    clean: true,
    dts: true,
    splitting: false,
    // Wrangler resolves `node:` built-ins under nodejs_compat; keep the prefix.
    removeNodeProtocol: false,
  },
]);
