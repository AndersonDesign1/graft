import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The folder this package is installed in, from a module's own URL: the
 * nearest one above it with a package.json.
 *
 * Found rather than counted in `..` steps, because a source file in `src/db/`
 * and the chunk it is built into in `dist/` sit at different depths. Path-form
 * (not `new URL(…)`) so bundlers don't try to resolve the folder as a module.
 */
export function packageRoot(moduleUrl: string): string {
  const start = dirname(fileURLToPath(moduleUrl));
  for (let at = start; ; at = dirname(at)) {
    if (existsSync(join(at, "package.json"))) return at;
    if (at === dirname(at)) return start;
  }
}
