import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** An import path is declared in three places, and each one fails for a different reader when it is missing. */
const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  exports: Record<string, { types: string; import: string }>;
  typesVersions: { "*": Record<string, string[]> };
};
/** Imported by URL, because the build config is outside what `tsc` checks here. */
const build = (await import(new URL("../tsup.config.ts", import.meta.url).href)) as {
  default: { entry: Record<string, string> };
};
const paths = Object.entries(manifest.exports)
  .filter(([path]) => path !== ".")
  .map(([path, files]) => ({ path: path.slice(2), ...files }));

describe("the import paths of @usegraft/core", () => {
  it.each(paths)("$path is built where package.json says it is", (entry) => {
    expect(build.default.entry).toHaveProperty([entry.path]);
    expect(entry).toMatchObject({
      import: `./dist/${entry.path}.js`,
      types: `./dist/${entry.path}.d.ts`,
    });
  });

  it("has types for a project on TypeScript's older module resolution", () => {
    // `moduleResolution: "node"`, which Next.js 15 writes, reads typesVersions and not exports.
    expect(manifest.typesVersions["*"]).toEqual(
      Object.fromEntries(paths.map(({ path, types }) => [path, [types]])),
    );
  });
});
