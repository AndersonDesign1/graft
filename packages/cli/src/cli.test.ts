import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "./cli";
import { COMMANDS } from "./registry";

let logs: string[];
let errors: string[];

beforeEach(() => {
  logs = [];
  errors = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.join(" "));
  });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args.join(" "));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("run", () => {
  it("prints the version", async () => {
    expect(await run(["--version"])).toBe(0);
    // Assert against the manifest, not a literal: a hardcoded expectation is
    // what let `graft --version` ship as "0.0.0" in 0.1.0.
    const { version } = createRequire(import.meta.url)("../package.json");
    expect(logs.join("\n")).toContain(version);
    expect(version).not.toBe("0.0.0");
  });

  it("prints help when called bare", async () => {
    expect(await run([])).toBe(0);
    expect(logs.join("\n")).toContain("Usage: graft");
  });

  it("rejects an unknown command as a usage error, on stderr only", async () => {
    expect(await run(["frobnicate"])).toBe(2);
    expect(errors.join("\n")).toContain('unknown command "frobnicate"');
    expect(logs).toEqual([]);
  });

  it("suggests the command a typo was meant to be", async () => {
    expect(await run(["complie"])).toBe(2);
    expect(errors).toEqual([
      'graft: unknown command "complie".',
      "Did you mean `graft compile`? Run `graft --help` to list the commands.",
    ]);
  });

  it("suggests the flag a typo was meant to be", async () => {
    expect(await run(["compile", "--jsno"])).toBe(2);
    expect(errors.join("\n")).toContain("Did you mean `--json`?");
  });

  it("refuses a flag the command does not take, instead of ignoring it", async () => {
    expect(await run(["init", "--apply"])).toBe(2);
    expect(errors.join("\n")).toContain('unknown option "--apply" for graft init.');
  });

  it("reports a usage error as one JSON line on stderr under --json", async () => {
    expect(await run(["compile", "--json", "--bogus"])).toBe(2);
    expect(logs).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(JSON.parse(errors[0] ?? "")).toEqual({
      error: "USAGE_INVALID",
      message: 'unknown option "--bogus" for graft compile.',
      fix: "Run `graft compile --help`.",
      details: { command: "compile", flag: "--bogus" },
    });
  });

  it("names a family's subcommands when one is missing", async () => {
    expect(await run(["db"])).toBe(2);
    expect(errors.join("\n")).toContain("Use one of: graft db migrate, graft db claim.");
  });

  it("graft help <command> is the command's --help", async () => {
    expect(await run(["help", "branch", "create"])).toBe(0);
    const viaHelp = logs.join("\n");
    logs = [];
    expect(await run(["branch", "create", "--help"])).toBe(0);
    expect(logs.join("\n")).toBe(viaHelp);
    expect(viaHelp).toMatch(/^Usage: graft branch create <name> \[--from <parent>\]/);
  });

  it("graft help exit-codes lists every exit code", async () => {
    expect(await run(["help", "exit-codes"])).toBe(0);
    expect(logs.join("\n")).toContain(
      "   3  A person has to approve the action first. Run `graft approve <id>`, then repeat it",
    );
  });

  it("graft commands --json describes every command and its flags", async () => {
    expect(await run(["commands", "--json"])).toBe(0);
    expect(logs).toHaveLength(1);
    const cli = JSON.parse(logs[0] ?? "");
    expect(cli.commands).toHaveLength(COMMANDS.length);
    const compile = cli.commands.find((command: { id: string }) => command.id === "compile");
    expect(compile).toMatchObject({
      usage: "graft compile [--branch <id>] [--prune-unknown] [--json]",
      json: true,
      database: "postgres",
    });
    expect(cli.exitCodes.map((exit: { code: number }) => exit.code)).toEqual([0, 1, 2, 3, 4]);
  });

  // Every command, read from the registry itself, so a command added later is
  // covered without editing this list.
  it.each(COMMANDS.map((spec) => spec.path.join(" ")))(
    "graft %s --help prints that command's usage and exits 0",
    async (command) => {
      expect(await run([...command.split(" "), "--help"])).toBe(0);
      expect(logs.join("\n")).toMatch(new RegExp(`^Usage: graft ${command}\\b`));
      expect(errors).toEqual([]);
    },
  );

  it("answers -h after other arguments, even incomplete ones, without running the command", async () => {
    expect(await run(["asset", "put", "-h"])).toBe(0);
    expect(logs.join("\n")).toContain("--overwrite");
    logs = [];
    expect(await run(["merge", "--into", "--help"])).toBe(0);
    expect(logs.join("\n")).toContain("Usage: graft merge");
  });

  it("an unknown command with --help still reports the unknown command", async () => {
    expect(await run(["frobnicate", "--help"])).toBe(2);
    expect(errors.join("\n")).toContain('unknown command "frobnicate"');
  });

  it("graft add with no item lists what can be added", async () => {
    expect(await run(["add", "--json"])).toBe(0);
    const { items } = JSON.parse(logs[0] ?? "");
    expect(items).toContainEqual(expect.objectContaining({ name: "comments" }));
    expect(errors).toEqual([]);
  });

  it.each(["db", "asset", "ci", "studio", "branch"])(
    "graft %s --help shows the whole family, including members with no command of their own",
    async (family) => {
      expect(await run([family, "--help"])).toBe(0);
      expect(logs.join("\n")).toMatch(new RegExp(`^Usage: graft ${family} `));
      expect(errors).toEqual([]);
    },
  );

  it("rejects an unknown branch subcommand as a usage error", async () => {
    expect(await run(["branch", "frobnicate"])).toBe(2);
    expect(errors.join("\n")).toContain('unknown branch subcommand "frobnicate"');
  });

  it("branch create requires a name", async () => {
    expect(await run(["branch", "create"])).toBe(2);
    expect(errors.join("\n")).toContain("missing <name> for graft branch create.");
  });

  it("branch drop requires a name", async () => {
    expect(await run(["branch", "drop"])).toBe(2);
    expect(errors.join("\n")).toContain("missing <name> for graft branch drop.");
  });

  it("merge requires a branch argument", async () => {
    expect(await run(["merge"])).toBe(2);
    expect(errors.join("\n")).toContain("missing <branch> for graft merge.");
  });

  it("requires a value for --into", async () => {
    expect(await run(["merge", "preview", "--into"])).toBe(2);
    expect(errors.join("\n")).toContain("--into requires a value");
  });

  it("requires a value for --from", async () => {
    expect(await run(["branch", "create", "x", "--from", "--json"])).toBe(2);
    expect(errors.join("\n")).toContain("--from requires a value");
  });

  it("requires a value for --backend", async () => {
    expect(await run(["branch", "create", "x", "--backend"])).toBe(2);
    expect(errors.join("\n")).toContain("--backend requires a value");
  });

  it("rejects an unknown branch backend before touching the db", async () => {
    expect(await run(["branch", "create", "x", "--backend", "dynamo"])).toBe(1);
    const output = errors.join("\n");
    expect(output).toContain("BRANCH_INVALID");
    expect(output).toContain("--backend neon");
  }, 30_000);

  // The merge guards run in an empty dir (no config, no db) — proving they
  // fire first. 30s timeout: the first dynamic import of the command module
  // pays vitest's cold transform of the migration-engine graph.
  it("merge refuses to merge a branch into itself before touching config or db", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-cli-merge-self-"));
    try {
      expect(await run(["merge", "preview", "--into", "preview"], { cwd: dir })).toBe(1);
      expect(errors.join("\n")).toContain("BRANCH_INVALID");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("merge refuses to merge main before touching config or db", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-cli-merge-main-"));
    try {
      expect(await run(["merge", "main"], { cwd: dir })).toBe(1);
      expect(errors.join("\n")).toContain("BRANCH_INVALID");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("rejects unknown options as usage errors", async () => {
    expect(await run(["compile", "--frob"])).toBe(2);
    expect(errors.join("\n")).toContain('unknown option "--frob" for graft compile.');
  });

  it("requires a value for --branch", async () => {
    expect(await run(["compile", "--branch"])).toBe(2);
    expect(errors.join("\n")).toContain("--branch requires a value");
  });

  it("init scaffolds a static project and its next steps mention no database", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-cli-init-"));
    try {
      expect(await run(["init", dir])).toBe(0);
      expect(existsSync(join(dir, "graft.config.ts"))).toBe(true);
      const output = logs.join("\n");
      expect(output).toContain("static index");
      expect(output).toContain("no database, no environment variables");
      expect(output).not.toContain("DATABASE_URL=postgres");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("init --postgres scaffolds the database tier and says to set DATABASE_URL", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-cli-init-pg-"));
    try {
      expect(await run(["init", dir, "--postgres"])).toBe(0);
      const output = logs.join("\n");
      expect(output).toContain("postgres index");
      expect(output).toContain("DATABASE_URL=postgres");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("add copies a primitive (+ its dep) into graft/ and regenerates the barrel", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-cli-add-"));
    try {
      await run(["init", dir]);
      logs = [];
      expect(await run(["add", "comments"], { cwd: dir })).toBe(0);
      expect(existsSync(join(dir, "graft", "comments.ts"))).toBe(true);
      expect(existsSync(join(dir, "graft", "scoped-access.ts"))).toBe(true);
      const barrel = readFileSync(join(dir, "graft", "index.ts"), "utf8");
      expect(barrel).toContain("mergePrimitives([comments, commentsCollections, scopedAccess])");
      expect(readFileSync(join(dir, "graft", "index.collections.ts"), "utf8")).toContain(
        "mergePrimitives([commentsCollections])",
      );
      expect(logs.join("\n")).toContain("graft compile");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("add --dry-run previews without writing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-cli-add-dry-"));
    try {
      await run(["init", dir]);
      logs = [];
      expect(await run(["add", "comments", "--dry-run"], { cwd: dir })).toBe(0);
      expect(existsSync(join(dir, "graft", "comments.ts"))).toBe(false);
      expect(logs.join("\n")).toContain("Would add");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("compile outside a project prints CONFIG_NOT_FOUND with its fix", async () => {
    const dir = mkdtempSync(join(tmpdir(), "graft-cli-noproj-"));
    try {
      expect(await run(["compile"], { cwd: dir })).toBe(1);
      const output = errors.join("\n");
      expect(output).toContain("CONFIG_NOT_FOUND");
      expect(output).toContain("fix:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Inside the package so the scaffolded config's `@usegraft/core` import resolves.
// Own subdir of .test-tmp: test files run in parallel.
const jsonProject = resolve(fileURLToPath(new URL(".", import.meta.url)), "../.test-tmp/cli-json");

describe("graft compile --json", () => {
  beforeEach(async () => {
    rmSync(jsonProject, { recursive: true, force: true });
    expect(await run(["init", jsonProject])).toBe(0);
    logs = [];
    errors = [];
  });

  afterEach(() => {
    rmSync(jsonProject, { recursive: true, force: true });
  });

  it("prints only the ChangeSet JSON on stdout and the human report on stderr", async () => {
    expect(await run(["compile", "--json"], { cwd: jsonProject })).toBe(0);
    expect(logs).toHaveLength(1);
    const output = JSON.parse(logs[0] ?? "");
    expect(Object.keys(output).sort()).toEqual(["branch", "changes", "gitSha"]);
    expect(output.branch).toBe("main");
    expect(output.gitSha === null || typeof output.gitSha === "string").toBe(true);
    expect(output.changes).toEqual({
      added: ["pages/home"],
      changed: [],
      removed: [],
      unchanged: 0,
    });
    expect(errors.join("\n")).toContain("Compiled 1 doc(s)");

    logs = [];
    expect(await run(["compile", "--json"], { cwd: jsonProject })).toBe(0);
    expect(JSON.parse(logs[0] ?? "").changes).toEqual({
      added: [],
      changed: [],
      removed: [],
      unchanged: 1,
    });
  }, 30_000);

  it("keeps stray console.log output off stdout", async () => {
    // Anything that logs mid-compile (here the config itself, in production a
    // Postgres notice) must not corrupt the JSON a deploy script pipes on.
    appendFileSync(join(jsonProject, "graft.config.ts"), '\nconsole.log("noise");\n');
    expect(await run(["compile", "--json"], { cwd: jsonProject })).toBe(0);
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0] ?? "").branch).toBe("main");
    expect(errors).toContain("noise");
    // The redirect ends with the compile.
    console.log("after");
    expect(logs).toContain("after");
  }, 30_000);

  it("keeps console.info, console.debug and raw stdout writes off stdout", async () => {
    appendFileSync(
      join(jsonProject, "graft.config.ts"),
      '\nconsole.info("noise-info");\nconsole.debug("noise-debug");\nprocess.stdout.write("noise-raw\\n");\n',
    );
    const stdout: string[] = [];
    const stderr: string[] = [];
    const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      stdout.push(String(chunk));
      return true;
    });
    const err = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });
    try {
      expect(await run(["compile", "--json"], { cwd: jsonProject })).toBe(0);
    } finally {
      out.mockRestore();
      err.mockRestore();
    }
    expect(stdout.join("")).not.toMatch(/noise/);
    expect(stderr.join("")).toContain("noise-raw");
    expect(errors).toEqual(expect.arrayContaining(["noise-info", "noise-debug"]));
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0] ?? "").branch).toBe("main");
  }, 30_000);

  it("prints nothing on stdout when the compile fails", async () => {
    expect(await run(["compile", "--json", "--branch", "preview"], { cwd: jsonProject })).toBe(1);
    expect(logs).toEqual([]);
    expect(errors.join("\n")).toContain("NEEDS_DATABASE");
  }, 30_000);
});

const checkProject = resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../.test-tmp/cli-check",
);

describe("graft check --json", () => {
  beforeEach(async () => {
    rmSync(checkProject, { recursive: true, force: true });
    expect(await run(["init", checkProject])).toBe(0);
    logs = [];
    errors = [];
  });

  afterEach(() => {
    rmSync(checkProject, { recursive: true, force: true });
  });

  it("lists each problem with its code and fix, and exits 1", async () => {
    writeFileSync(
      join(checkProject, "content/pages/about.mdx"),
      "---\ntitle: About\ntagline: 42\n---\nHi.\n",
    );
    expect(await run(["check", "--json"], { cwd: checkProject })).toBe(1);
    expect(logs).toHaveLength(1);
    const result = JSON.parse(logs[0] ?? "");
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatchObject({
      code: "SCHEMA_VALIDATION_FAILED",
      message: 'pages/about.mdx does not match collection "pages"',
    });
    expect(result.problems[0].fix).toContain("tagline");
  }, 30_000);

  it("prints a clean result on a project with no problems", async () => {
    expect(await run(["check", "--json"], { cwd: checkProject })).toBe(0);
    expect(JSON.parse(logs[0] ?? "")).toEqual({ documents: 1, problems: [] });
  }, 30_000);
});
