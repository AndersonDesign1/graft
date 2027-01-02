import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openStaticIndex } from "@usegraft/core/db/static";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { terminalSafe } from "../output";
import { announce, devCommand, studioLines } from "./dev";
import { initCommand } from "./init";

/** Runs once Studio is up, before `graft dev` hears that it is. */
const starting: { beforeUp?: () => Promise<void> } = {};
vi.mock("./studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./studio")>();
  return {
    ...actual,
    startStudio: async (options: Parameters<typeof actual.startStudio>[0]) => {
      const running = await actual.startStudio(options);
      const hook = starting.beforeUp;
      starting.beforeUp = undefined;
      await hook?.();
      return running;
    },
  };
});

describe("announce", () => {
  it("says nothing when nothing was published", () => {
    expect(announce([])).toEqual([]);
  });

  it("names who published what, once each, and the command to run", () => {
    expect(
      announce([
        { path: "posts/spring-sale.mdx", version: "a", publishedBy: "Ana" },
        { path: "posts/spring-sale.mdx", version: "b", publishedBy: "Ana" },
        { path: "pages/old.mdx", version: null, publishedBy: "Ben" },
      ]),
    ).toEqual([
      "Ana published posts/spring-sale.",
      "Ben published pages/old (deleted).",
      "Run graft pull to bring it into your files.",
    ]);
  });
});

describe("announce with a publisher's name", () => {
  it("prints no escape sequence from the name or the path", () => {
    const lines = announce([
      { path: "posts/a\x1b[2J.mdx", version: "a", publishedBy: "Eve\x1b]8;;http://x\x07" },
    ]);
    const text = lines.join("\n");
    expect(text).toBe(terminalSafe(text));
    expect(text).toContain("\uFFFD");
    expect(lines[0]).toContain("Eve");
  });
});

// Each runs a real compile, file watchers and a child process: give them room.
describe("graft dev -- <command>", { timeout: 30_000 }, () => {
  const here = fileURLToPath(new URL(".", import.meta.url));
  // Inside the package so the scaffolded config's `@usegraft/core` import resolves.
  const projectDir = resolve(here, "../../.test-tmp/dev");
  const indexPath = join(projectDir, ".graft", "index.db");

  beforeAll(() => {
    rmSync(projectDir, { recursive: true, force: true });
    mkdirSync(projectDir, { recursive: true });
    initCommand({ targetDir: projectDir });
  });
  afterAll(() => rmSync(projectDir, { recursive: true, force: true }));

  /** The command graft dev runs: Node with this script, as a dev server would be. */
  const node = (script: string) => [process.execPath, "-e", script];

  it("starts the command after the first compile, and ends with its exit code", async () => {
    const code = await devCommand({
      cwd: projectDir,
      command: node(
        `process.exit(require("node:fs").existsSync(${JSON.stringify(indexPath)}) ? 3 : 4)`,
      ),
    });
    expect(code).toBe(3);
  });

  it("recompiles while the command runs, so an edit reaches the index it reads", async () => {
    // Edit a document, then exit once the index file is replaced.
    const script = `
      const fs = require("node:fs");
      const path = require("node:path");
      const index = ${JSON.stringify(indexPath)};
      const doc = path.join(${JSON.stringify(projectDir)}, "content/pages/home.mdx");
      fs.watch(path.dirname(index), (_event, name) => {
        if (name === path.basename(index)) process.exit(0);
      });
      fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replace(/^title: .*$/m, "title: Edited live"));
    `;
    expect(await devCommand({ cwd: projectDir, command: node(script) })).toBe(0);

    const index = await openStaticIndex(indexPath);
    try {
      const [home] = await index.readContent({ collection: "pages", slug: "home" });
      expect(home?.data.title).toBe("Edited live");
    } finally {
      await index.close();
    }
  });

  it("waits for a compile that succeeds before starting the command", async () => {
    const doc = join(projectDir, "content/pages/home.mdx");
    const good = readFileSync(doc, "utf8");
    rmSync(indexPath, { force: true });
    // A fresh checkout with a broken document: no index until it is fixed.
    writeFileSync(doc, good.replace(/^title: .*$/m, "title: 42"));
    // Fix the document once graft dev says it is waiting for that.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const logs = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      if (String(line).startsWith("Fix the error above")) writeFileSync(doc, good);
    });
    try {
      const code = await devCommand({
        cwd: projectDir,
        command: node(
          `process.exit(require("node:fs").existsSync(${JSON.stringify(indexPath)}) ? 3 : 4)`,
        ),
      });
      expect(errors).toHaveBeenCalledWith(
        expect.stringContaining("error SCHEMA_VALIDATION_FAILED"),
      );
      expect(code).toBe(3);
    } finally {
      errors.mockRestore();
      logs.mockRestore();
      writeFileSync(doc, good);
    }
  });

  /** A port nothing listens on, for Studio. */
  async function freePort(): Promise<number> {
    const probe = createServer();
    await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
    const address = probe.address();
    await new Promise<void>((done) => probe.close(() => done()));
    if (typeof address !== "object" || address === null) throw new Error("no port");
    return address.port;
  }

  it("with --studio, serves Studio before the command starts, and a save there reaches the index", async () => {
    const port = await freePort();
    const studio = `http://127.0.0.1:${port}`;
    // As a person would: read the page in Studio, change its title, save, and
    // wait for the index the site reads to be replaced.
    const script = `
      const fs = require("node:fs");
      const path = require("node:path");
      const index = ${JSON.stringify(indexPath)};
      (async () => {
        const entry = "${studio}/api/studio/v1/entry";
        const read = await fetch(entry + "?collection=pages&slug=home");
        if (read.status !== 200) process.exit(10);
        const home = await read.json();
        fs.watch(path.dirname(index), (_event, name) => {
          if (name === path.basename(index)) process.exit(0);
        });
        const saved = await fetch(entry, {
          method: "PUT",
          headers: { "content-type": "application/json", origin: "${studio}" },
          body: JSON.stringify({
            collection: "pages",
            slug: "home",
            data: { ...home.data, title: "Edited in Studio" },
            body: home.body,
          }),
        });
        if (saved.status !== 200) { console.error(await saved.text()); process.exit(11); }
      })().catch((error) => { console.error(error); process.exit(12); });
    `;
    const lines: string[] = [];
    const logs = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    let code: number;
    try {
      code = await devCommand({
        cwd: projectDir,
        studio: true,
        studioPort: port,
        command: node(script),
      });
    } finally {
      logs.mockRestore();
    }
    expect(code).toBe(0);
    const at = lines.indexOf(`Studio: ${studio}/`);
    expect(lines.slice(at, at + 3)).toEqual([
      `Studio: ${studio}/`,
      "Try it: open Studio, change a title and save, then reload the site.",
      `Starting ${process.execPath} -e ${script}`,
    ]);

    const index = await openStaticIndex(indexPath);
    try {
      const [home] = await index.readContent({ collection: "pages", slug: "home" });
      expect(home?.data.title).toBe("Edited in Studio");
    } finally {
      await index.close();
    }
    // Stopped with graft dev: nothing answers on its port.
    await expect(fetch(`${studio}/`)).rejects.toThrow();
  });

  it("with --studio, restarts Studio when graft.config.ts changes, so it edits the new schema", async () => {
    const port = await freePort();
    const studio = `http://127.0.0.1:${port}`;
    const configPath = join(projectDir, "graft.config.ts");
    const original = readFileSync(configPath, "utf8");
    const withNotes = original
      .replace(
        "// Your own collections",
        `export const notes = defineCollection({
  name: "notes",
  description: "Short notes.",
  fields: { title: field.string({ description: "Note title." }) },
});

// Your own collections`,
      )
      .replace("{ collections: { pages } }", "{ collections: { pages, notes } }");
    expect(withNotes).toContain("{ collections: { pages, notes } }");
    // Add a collection while everything runs, then wait for Studio to list it.
    const script = `
      const fs = require("node:fs");
      const notes = "${studio}/api/studio/v1/entries?collection=notes";
      (async () => {
        const before = await fetch(notes);
        if (before.status === 200) process.exit(20);
        fs.writeFileSync(${JSON.stringify(configPath)}, ${JSON.stringify(withNotes)});
        for (let i = 0; i < 200; i++) {
          const after = await fetch(notes).catch(() => null);
          if (after && after.status === 200) process.exit(0);
          await new Promise((done) => setTimeout(done, 100));
        }
        process.exit(21);
      })().catch((error) => { console.error(error); process.exit(22); });
    `;
    const lines: string[] = [];
    const logs = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    try {
      const code = await devCommand({
        cwd: projectDir,
        studio: true,
        studioPort: port,
        command: node(script),
      });
      expect(code).toBe(0);
      expect(lines).toContain("Studio restarted with the new graft.config.ts");
    } finally {
      logs.mockRestore();
      writeFileSync(configPath, original);
    }
  });

  it("with --studio, restarts Studio for a config saved while it was starting", async () => {
    const port = await freePort();
    const configPath = join(projectDir, "graft.config.ts");
    const original = readFileSync(configPath, "utf8");
    let restarted!: () => void;
    const studioRestarted = new Promise<void>((done) => {
      restarted = done;
    });
    let reloaded = false;
    let recompiled!: () => void;
    const newConfigCompiled = new Promise<void>((done) => {
      recompiled = done;
    });
    const logs = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      // The compile's own line comes after the one that says the config was read.
      if (reloaded) recompiled();
      if (String(line) === "reloaded graft.config.ts") reloaded = true;
      if (String(line) === "Studio restarted with the new graft.config.ts") restarted();
    });
    const stopFile = join(projectDir, "stop");
    // Studio has read the old config by now, and graft dev doesn't have it yet.
    starting.beforeUp = async () => {
      writeFileSync(configPath, `${original}\n// edited while Studio starts\n`);
      await newConfigCompiled;
    };
    try {
      const running = devCommand({
        cwd: projectDir,
        studio: true,
        studioPort: port,
        command: node(
          `setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(stopFile)})) process.exit(0); }, 50)`,
        ),
      });
      await studioRestarted;
      writeFileSync(stopFile, "");
      expect(await running).toBe(0);
    } finally {
      logs.mockRestore();
      rmSync(stopFile, { force: true });
      writeFileSync(configPath, original);
    }
  });

  it("with --studio, restarts Studio once the content fits a new config", async () => {
    const configPath = join(projectDir, "graft.config.ts");
    const original = readFileSync(configPath, "utf8");
    const page = join(projectDir, "content/pages/home.mdx");
    const good = readFileSync(page, "utf8");
    const stopFile = join(projectDir, "stop");
    let reloaded = false;
    let restarted!: () => void;
    const studioRestarted = new Promise<void>((done) => {
      restarted = done;
    });
    let up!: () => void;
    const studioUp = new Promise<void>((done) => {
      up = done;
    });
    const logs = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      if (String(line).startsWith("Studio: ")) up();
      if (String(line) === "reloaded graft.config.ts") reloaded = true;
      if (String(line) === "Studio restarted with the new graft.config.ts") restarted();
    });
    // The page no longer fits when the new config arrives: fix it then.
    const errors = vi.spyOn(console, "error").mockImplementation(() => {
      if (reloaded) writeFileSync(page, good);
    });
    try {
      const running = devCommand({
        cwd: projectDir,
        studio: true,
        studioPort: await freePort(),
        command: node(
          `setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(stopFile)})) process.exit(0); }, 50)`,
        ),
      });
      await studioUp;
      writeFileSync(page, good.replace(/^title: .*$/m, "title: 42"));
      writeFileSync(configPath, `${original}\n// edited\n`);
      await studioRestarted;
      writeFileSync(stopFile, "");
      expect(await running).toBe(0);
    } finally {
      logs.mockRestore();
      errors.mockRestore();
      rmSync(stopFile, { force: true });
      writeFileSync(page, good);
      writeFileSync(configPath, original);
    }
  });

  it("with --studio, restarts Studio when graft.collections.ts changes", async () => {
    const port = await freePort();
    const studio = `http://127.0.0.1:${port}`;
    const configPath = join(projectDir, "graft.config.ts");
    const collectionsPath = join(projectDir, "graft.collections.ts");
    const original = readFileSync(configPath, "utf8");
    const importing = `import { extra } from "./graft.collections";\n${original.replace(
      "{ collections: { pages } }",
      "{ collections: { pages, ...extra } }",
    )}`;
    expect(importing).toContain("{ collections: { pages, ...extra } }");
    const withNotes = `import { defineCollection, field } from "@usegraft/core";
export const extra = {
  notes: defineCollection({
    name: "notes",
    description: "Short notes.",
    fields: { title: field.string({ description: "Note title." }) },
  }),
};
`;
    writeFileSync(collectionsPath, "export const extra = {};\n");
    writeFileSync(configPath, importing);
    // Add a collection in graft.collections.ts alone, then wait for Studio to list it.
    const script = `
      const fs = require("node:fs");
      const notes = "${studio}/api/studio/v1/entries?collection=notes";
      (async () => {
        const before = await fetch(notes);
        if (before.status === 200) process.exit(20);
        fs.writeFileSync(${JSON.stringify(collectionsPath)}, ${JSON.stringify(withNotes)});
        for (let i = 0; i < 200; i++) {
          const after = await fetch(notes).catch(() => null);
          if (after && after.status === 200) process.exit(0);
          await new Promise((done) => setTimeout(done, 100));
        }
        process.exit(21);
      })().catch((error) => { console.error(error); process.exit(22); });
    `;
    const lines: string[] = [];
    const logs = vi.spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    try {
      const code = await devCommand({
        cwd: projectDir,
        studio: true,
        studioPort: port,
        command: node(script),
      });
      expect(code).toBe(0);
      expect(lines).toContain("Studio restarted with the new graft.config.ts");
    } finally {
      logs.mockRestore();
      writeFileSync(configPath, original);
      rmSync(collectionsPath, { force: true });
    }
  });

  it("with --studio and a port that is taken, says so and how to fix it", async () => {
    const taken = createServer();
    await new Promise<void>((done) => taken.listen(0, "127.0.0.1", done));
    const address = taken.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const code = await devCommand({
        cwd: projectDir,
        studio: true,
        studioPort: port,
        command: node("process.exit(0)"),
      });
      expect(code).toBe(1);
      expect(errors.mock.calls.flat().join("\n")).toContain(
        `Studio could not start: port ${port} is already in use.`,
      );
    } finally {
      errors.mockRestore();
      await new Promise<void>((done) => taken.close(() => done()));
    }
  });

  it("fails when the command cannot start", async () => {
    const code = await devCommand({ cwd: projectDir, command: ["graft-no-such-command"] });
    // spawn reports a missing program itself, as 127. On Windows the command
    // runs through cmd.exe, which exits with its own code for a missing one.
    if (process.platform === "win32") expect(code).not.toBe(0);
    else expect(code).toBe(127);
  });
});

describe("what graft dev --studio prints", () => {
  it("names Studio's address and the first edit to try", () => {
    expect(studioLines("http://127.0.0.1:4983", true)).toEqual([
      "Studio: http://127.0.0.1:4983/",
      "Try it: open Studio, change a title and save, then reload the site.",
    ]);
    expect(studioLines("http://127.0.0.1:4983", false)).toEqual([
      "Studio: http://127.0.0.1:4983/",
      "Try it: open Studio, change a title and save. graft dev recompiles the content.",
    ]);
  });
});
