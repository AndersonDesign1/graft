/**
 * graft init — scaffold a Graft project: schema as owned code, content as files,
 * an llms.txt so the next agent that opens the directory knows the loop, and
 * the MCP config and AGENTS.md block agents.ts writes. The handler then adds the
 * packages the project is missing (packages.ts).
 *
 * The default is the **static index**: `graft compile` writes a SQLite artifact
 * and the project runs with no database and no environment variables at all.
 * `--postgres` scaffolds the Postgres tier instead (operational data, typed
 * functions, DB branching). A static project that later needs those is taught
 * the upgrade by NEEDS_DATABASE at the moment it needs it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { GraftError } from "@usegraft/core/contracts";
import { setUpAgents, type AgentFile } from "../agents";
import {
  barrelSource,
  COLLECTIONS_BARREL_FILE,
  collectionsBarrelSource,
} from "@usegraft/mcp/registry";
import { CONFIG_FILENAMES } from "../config";

export type InitDriver = "static" | "postgres";

const configTemplate = (driver: InitDriver): string => `/**
 * The schema for this project — collections defined as owned code.
 * Agents: this is the single source of truth for what content exists.
 * Add fields here, then author documents in content/<collection>/<slug>.mdx.
 *
 * Primitives you add with \`graft add\` live under graft/ and are merged in via
 * the generated graft/index.ts barrel — you never edit the import below.
 */
import { defineCollection, field, mergePrimitives } from "@usegraft/core";
import * as primitives from "./graft";

${
  driver === "static"
    ? `// Where the content index lives. "static" compiles to .graft/index.db —
// no database, no env vars. Switch to "postgres" (with DATABASE_URL) when you
// need operational data, typed functions, or database branching.
export const index = "static";`
    : `// The content index lives in Postgres (DATABASE_URL). Content-only projects
// can use \`export const index = "static"\` instead and drop the database.
export const index = "postgres";`
}

export const pages = defineCollection({
  name: "pages",
  description: "Pages rendered by your site.",
  fields: {
    title: field.string({ description: "Page headline and <title>." }),
    tagline: field.string({ optional: true, description: "Short line under the headline." }),
  },
});

// Your own collections/functions + everything under graft/ (added via \`graft add\`).
// mergePrimitives throws CONFIG_INVALID on a duplicate key — never a silent override.
export const { collections, functions } = mergePrimitives([{ collections: { pages } }, primitives]);
`;

const homeTemplate = (driver: InitDriver): string => `---
title: Hello, Graft
tagline: ${driver === "static" ? "Content lives in git; the index is a file." : "Content lives in git; Postgres is the index."}
---

Edit this file, then run \`graft compile\` (or keep \`graft dev\` running) to
project it into the content index.
`;

export const GITIGNORE_TEMPLATE = `# The compiled content index — derived from the files in git.
# Rebuild it any time with \`graft compile\`; build it in CI before your app builds.
.graft/
`;

export const llmsTemplate = (driver: InitDriver): string => `# Graft project — agent guide

Everything is code. Content lives in MDX files; git is authoritative; the
content index is derived. If they disagree, git wins — recompile.

- Schema: graft.config.ts (defineCollection/field over Zod). The single source of truth.
- Documents: content/<collection>/<slug>.mdx — frontmatter must satisfy the collection schema.
- Slugs are kebab-case; a frontmatter \`slug:\` overrides the filename.
- Project into the index: \`graft compile\` (one-shot) or \`graft dev\` (watch mode).
${
  driver === "static"
    ? `- This project uses the **static index** (\`index = "static"\` in graft.config):
  compile writes .graft/index.db — a SQLite artifact. No database, no env vars.
- The artifact is derived, so it is git-ignored. Run \`graft compile\` before your
  app builds (e.g. build command: \`graft compile && next build\`) so it ships with
  the deploy.
- Read it from your app with \`openStaticIndex(".graft/index.db")\` from
  "@usegraft/core/db", passed to \`createClient({ index, collections })\`.
- Branches here are just **git branches**: each checkout compiles its own artifact.
- Operational data (form submissions, orders, comments), typed functions, and
  database branching need the Postgres tier. Adding one fails with NEEDS_DATABASE,
  whose \`fix\` is the upgrade: set DATABASE_URL and \`export const index = "postgres"\`.`
    : `- Both need DATABASE_URL in .env (any parent directory works).
- One project = one database. Never point DATABASE_URL at another project's
  index — compile refuses with INDEX_OWNERSHIP rather than purge its documents.`
}
- Primitives: add owned building blocks with \`graft add <item>\` — they land under
  graft/ and wire in automatically (the generated graft/index.ts barrel; no config
  edit). Run \`graft add\` with no name to list what's available.
- Every Graft error carries a \`fix\` — do what it says, then retry.
- Ship changes as git commits; every projection records the git SHA it compiled from.
`;

function scaffoldFor(driver: InitDriver): Record<string, string> {
  const files: Record<string, string> = {
    "graft.config.ts": configTemplate(driver),
    // The generated barrel graft add regenerates; empty until the first `graft add`.
    [join("graft", "index.ts")]: barrelSource([]),
    [join("graft", COLLECTIONS_BARREL_FILE)]: collectionsBarrelSource([]),
    [join("content", "pages", "home.mdx")]: homeTemplate(driver),
    "llms.txt": llmsTemplate(driver),
  };
  // Only static mode produces a build artifact worth ignoring.
  if (driver === "static") files[".gitignore"] = GITIGNORE_TEMPLATE;
  return files;
}

export interface InitResult {
  projectDir: string;
  driver: InitDriver;
  /** Relative paths written (existing files are left untouched and not listed). */
  created: string[];
  /**
   * Existing files init added a line to: `.gitignore` (the index) and
   * `package.json` (`graft compile` before the build), static index only.
   */
  updated: string[];
  /** The agent files, and what happened to each. Empty with --no-agents. */
  agents: AgentFile[];
}

/** Whether a .gitignore already ignores the index directory. */
function ignoresIndex(gitignore: string): boolean {
  return gitignore.split(/\r?\n/).some((line) => /^\/?\.graft(\/|\/\*\*?)?\s*$/.test(line.trim()));
}

/** Add the index to a .gitignore the project already has. True when it changed. */
function ignoreIndexIn(path: string): boolean {
  const current = readFileSync(path, "utf8");
  if (ignoresIndex(current)) return false;
  const separator = current === "" || current.endsWith("\n") ? "" : "\n";
  writeFileSync(path, `${current}${separator}\n${GITIGNORE_TEMPLATE}`, "utf8");
  return true;
}

/**
 * Put `graft compile` in front of the project's build script, so a deploy
 * ships an index built from the files it deploys, and a file that fails the
 * schema fails the build instead of being left out of it. True when it changed.
 */
function compileBeforeBuild(path: string): boolean {
  const raw = readFileSync(path, "utf8");
  let pkg: unknown;
  try {
    pkg = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!pkg || typeof pkg !== "object" || !("scripts" in pkg)) return false;
  const { scripts } = pkg;
  if (!scripts || typeof scripts !== "object" || !("build" in scripts)) return false;
  const { build } = scripts;
  if (typeof build !== "string" || build.trim() === "" || /\bgraft\s+compile\b/.test(build)) {
    return false;
  }
  // A script with its own operators (`next build || next build --webpack`) is
  // grouped, so no part of it runs after a failed compile. sh and cmd.exe both
  // read the parentheses as a group.
  const guarded = /[|&;]/.test(build) ? `(${build.trim()})` : build;
  Object.assign(scripts, { build: `graft compile && ${guarded}` });
  const indent = /^[ \t]+(?=")/m.exec(raw)?.[0] ?? "  ";
  writeFileSync(
    path,
    `${JSON.stringify(pkg, null, indent)}${raw.endsWith("\n") ? "\n" : ""}`,
    "utf8",
  );
  return true;
}

export function initCommand(options: {
  targetDir: string;
  driver?: InitDriver;
  /** False leaves AGENTS.md, CLAUDE.md and the MCP configs out (--no-agents). */
  agents?: boolean;
}): InitResult {
  const projectDir = resolve(options.targetDir);
  const driver = options.driver ?? "static";

  for (const name of CONFIG_FILENAMES) {
    if (existsSync(join(projectDir, name))) {
      throw new GraftError({
        code: "ALREADY_INITIALIZED",
        message: `${name} already exists in ${projectDir}.`,
        fix: "This is already a Graft project. Evolve it by editing the existing graft.config.ts, or run `graft init <dir>` against an empty directory. To set up the MCP server and AGENTS.md, run `npx @usegraft/cli agents` in that folder.",
      });
    }
  }

  const created: string[] = [];
  const existing = new Set<string>();
  for (const [relPath, body] of Object.entries(scaffoldFor(driver))) {
    const absPath = join(projectDir, relPath);
    if (existsSync(absPath)) {
      existing.add(relPath);
      continue;
    }
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, body, "utf8");
    created.push(relPath);
  }

  // Only the static index is a build artifact: it must be ignored by git and
  // built before the app is. A Postgres index is compiled into the database.
  const updated: string[] = [];
  if (driver === "static") {
    if (existing.has(".gitignore") && ignoreIndexIn(join(projectDir, ".gitignore"))) {
      updated.push(".gitignore");
    }
    const pkgPath = join(projectDir, "package.json");
    if (existsSync(pkgPath) && compileBeforeBuild(pkgPath)) updated.push("package.json");
  }

  const agents = options.agents === false ? [] : setUpAgents(projectDir);

  return { projectDir, driver, created, updated, agents };
}
