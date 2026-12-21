/**
 * Copies Studio's built screens from @usegraft/studio into public/studio, the
 * static assets the Worker serves them from. Wrangler runs it before every
 * dev, deploy and build (`build.command` in wrangler.jsonc).
 */
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The package's entry is dist/index.js; its screens are built beside it.
const ui = join(dirname(fileURLToPath(import.meta.resolve("@usegraft/studio"))), "ui");
if (!existsSync(join(ui, "index.html"))) {
  console.error(`No Studio build at ${ui}. Run npm install first.`);
  process.exit(1);
}
const target = join(import.meta.dirname, "..", "public", "studio");
rmSync(target, { recursive: true, force: true });
cpSync(ui, target, { recursive: true });
console.log("copied Studio's screens to public/studio");
