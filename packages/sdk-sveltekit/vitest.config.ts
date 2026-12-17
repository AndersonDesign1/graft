/**
 * Compiles the package's `.svelte` files for the server, so a test can render
 * `MdxContent` with Svelte's own `render` and read the HTML. No app or
 * SvelteKit is involved.
 */
import { readFileSync } from "node:fs";
import { compile } from "svelte/compiler";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    {
      name: "compile-svelte-for-tests",
      transform(_code, id) {
        if (!id.endsWith(".svelte")) return null;
        const result = compile(readFileSync(id, "utf8"), { filename: id, generate: "server" });
        return { code: result.js.code, map: result.js.map };
      },
    },
  ],
});
