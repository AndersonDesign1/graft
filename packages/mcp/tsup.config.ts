import { defineConfig } from "tsup";
import { listItems } from "./src/registry";

/**
 * The catalogue `list_registry` answers from, written into the build. A server
 * that an app bundles (Next.js, a Worker, Nitro) has no registry/ folder beside
 * it to read, and this way none needs a bundler setting to keep one.
 */
const define = { GRAFT_REGISTRY_ITEMS: JSON.stringify(listItems()) };

export default defineConfig({
  entry: {
    index: "src/index.ts",
    explain: "src/explain.ts",
    local: "src/local.ts",
    registry: "src/registry/index.ts",
  },
  define,
  format: ["esm"],
  dts: true,
  clean: true,
});
