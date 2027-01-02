import { listItems } from "@usegraft/mcp/registry";
import { defineConfig } from "tsup";

/**
 * A server bundled by Wrangler or Nitro has no registry directory to read, so
 * the catalogue `list_registry` answers from is written into hosted.ts here.
 */
const hosted = { GRAFT_REGISTRY_ITEMS: JSON.stringify(listItems()) };

export default defineConfig([
  {
    entry: ["src/index.ts", "src/update-check.ts"],
    format: ["esm"],
    // Everything but the library entries, which the builds below own and may
    // already have written: they all run at once.
    clean: ["**/*", "!cloudflare/**", "!nitro/**"],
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
    define: hosted,
  },
  {
    // `@usegraft/cli/nitro`: the module nitro.config imports, and the file the
    // server it builds imports by path. Two entries, because one runs at build
    // time with a filesystem and the other is bundled for any host.
    entry: { nitro: "src/nitro.ts", "nitro-runtime": "src/nitro-runtime.ts" },
    outDir: "dist/nitro",
    format: ["esm"],
    clean: true,
    dts: { entry: { nitro: "src/nitro.ts" } },
    splitting: false,
    removeNodeProtocol: false,
    define: hosted,
  },
]);
