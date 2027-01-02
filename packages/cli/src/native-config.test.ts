/**
 * graft.config loads in Node's own module loader, and in jiti when Node can't
 * take it. Run through the built CLI: a test runner loads modules its own way.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const here = fileURLToPath(new URL(".", import.meta.url));
const bin = resolve(here, "../dist/index.js");
const hook = pathToFileURL(resolve(here, "../test/forbid-postgres.mjs")).href;
// Inside the package so the configs' `@usegraft/core` import resolves.
const project = resolve(here, "../.test-tmp/native-config");
let cacheHome: string | undefined;

beforeEach(() => {
  if (!existsSync(bin)) {
    throw new Error(
      "packages/cli/dist is missing. Build it first: pnpm -r --filter @usegraft/cli... run build",
    );
  }
  cacheHome = mkdtempSync(join(tmpdir(), "graft-native-config-"));
  rmSync(project, { recursive: true, force: true });
  mkdirSync(join(project, "content/pages"), { recursive: true });
  writeFileSync(join(project, "content/pages/home.mdx"), "---\ntitle: Home\n---\n\nHi.\n");
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
  if (cacheHome) rmSync(cacheHome, { recursive: true, force: true });
});

const write = (files: Record<string, string>): void => {
  for (const [name, text] of Object.entries(files)) {
    const file = join(project, name);
    mkdirSync(resolve(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
};

/** Run `graft schema --json`, and say whether jiti had to load the config. */
function schema(): { fields: string[]; usedJiti: boolean; stderr: string } {
  const run = spawnSync(process.execPath, ["--import", hook, bin, "schema", "--json"], {
    cwd: project,
    encoding: "utf8",
    env: { ...process.env, FORBID: "jiti", XDG_CACHE_HOME: cacheHome },
  });
  const answer = run.status === 0 ? JSON.parse(run.stdout) : { collections: [] };
  return {
    fields: answer.collections.flatMap((collection: { fields: { name: string }[] }) =>
      collection.fields.map((field) => field.name),
    ),
    usedJiti: run.stderr.includes("[forbidden-import] jiti"),
    stderr: run.stderr,
  };
}

const config = (imports: string, collections: string, rest = ""): string => `
import { defineCollection, field } from "@usegraft/core";
${imports}
export const index = "static";
export const collections = { ${collections} };
${rest}`;
const pages = (...fields: string[]): string =>
  `defineCollection({ name: "pages", fields: { ${fields.map((f) => `${f}: field.string({ optional: true })`).join(", ")} } })`;

describe("loading graft.config", () => {
  it("runs TypeScript, and imports with no extension, in Node", () => {
    write({
      "graft.config.ts": config(
        'import type { Extra } from "./types";\nimport * as more from "./graft";',
        "...more",
        "const unused: Extra | undefined = undefined as Extra | undefined;\nvoid unused;",
      ),
      "types.ts": "export interface Extra { a: string }",
      "graft/index.ts": 'export { pages } from "../pages.js";',
      "pages.ts": `import { defineCollection, field } from "@usegraft/core";\nexport const pages = ${pages("title", "intro")};`,
    });
    const first = schema();
    expect(first).toEqual({ fields: ["title", "intro"], usedJiti: false, stderr: "" });
    // Once more, now that the files without their types are kept on disk.
    expect(schema()).toEqual(first);
  });

  it("sees an edit to a file the config imports", () => {
    write({
      "graft.config.ts": config('import { pages } from "./pages";', "pages"),
      "pages.ts": `import { defineCollection, field } from "@usegraft/core";\nexport const pages = ${pages("title")};`,
    });
    expect(schema().fields).toEqual(["title"]);
    write({
      "pages.ts": `import { defineCollection, field } from "@usegraft/core";\nexport const pages = ${pages("title", "added")};`,
    });
    expect(schema()).toMatchObject({ fields: ["title", "added"], usedJiti: false });
  });

  it.each<[string, Record<string, string>]>([
    [
      "an enum",
      {
        "graft.config.ts": config(
          "enum Kind { A = 'a' }",
          `pages: ${pages("title")}`,
          "void Kind;",
        ),
      },
    ],
    [
      "a JSON import",
      {
        "graft.config.ts": config(
          'import extra from "./extra.json";',
          `pages: ${pages("title")}`,
          "void extra;",
        ),
        "extra.json": "{}",
      },
    ],
    [
      "a default export",
      {
        "graft.config.ts": `import { defineCollection, field } from "@usegraft/core";\nexport default { index: "static", collections: { pages: ${pages("title")} } };`,
      },
    ],
    [
      "CommonJS beside it",
      {
        "graft.config.ts": config(
          'import { label } from "./label.cjs";',
          `pages: ${pages("title")}`,
          "void label;",
        ),
        "label.cjs": 'exports["la" + "bel"] = "x";',
      },
    ],
  ])("leaves %s to jiti", (_name, files) => {
    write(files);
    expect(schema()).toMatchObject({ fields: ["title"], usedJiti: true });
  });

  it("is read again by graft dev, with the files it imports", async () => {
    const collections = (...fields: string[]): string =>
      `import { defineCollection, field } from "@usegraft/core";\nexport const pages = ${pages("title")};\n${fields.map((name) => `export const ${name} = defineCollection({ name: "${name}", fields: {} });`).join("\n")}`;
    write({
      "graft.config.ts": config('import * as all from "./graft.collections";', "...all"),
      "graft.collections.ts": collections(),
      "content/notes/first.mdx": "Hi.\n",
    });
    const dev = spawn(process.execPath, [bin, "dev"], {
      cwd: project,
      env: { ...process.env, XDG_CACHE_HOME: cacheHome },
    });
    const closed = new Promise<void>((done) => dev.once("close", () => done()));
    let output = "";
    const shows = (text: string): Promise<void> =>
      new Promise((done, fail) => {
        const settle = (finish: () => void): void => {
          dev.stdout.off("data", look);
          dev.stderr.off("data", look);
          dev.off("close", ended);
          finish();
        };
        const look = (chunk?: Buffer): void => {
          output += chunk?.toString() ?? "";
          if (output.includes(text)) settle(done);
        };
        const ended = (): void =>
          settle(() => fail(new Error(`graft dev ended before it printed ${text}: ${output}`)));
        dev.stdout.on("data", look);
        dev.stderr.on("data", look);
        dev.once("close", ended);
        look();
      });
    try {
      await shows("Watching");
      // No collection claims content/notes yet.
      expect(output).not.toContain("Compiled 2 doc(s)");
      write({ "graft.collections.ts": collections("notes") });
      await shows("Compiled 2 doc(s)");
    } finally {
      dev.kill();
      await closed;
    }
  }, 30_000);

  it("reports what a config throws, having run it once", () => {
    write({ "graft.config.ts": 'console.error("ran");\nthrow new Error("no database yet");' });
    const { stderr, usedJiti } = schema();
    expect(stderr).toContain("no database yet");
    // Its own error, so it is not run a second time to get the same one.
    expect(stderr.split("\n").filter((line) => line === "ran")).toHaveLength(1);
    expect(usedJiti).toBe(false);
  });
});
