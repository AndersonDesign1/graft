/**
 * The npm side of setup: which package manager a project uses, which Graft
 * packages it still needs, and adding them.
 *
 * It runs the project's own package manager (`pnpm add`, `npm install`)
 * rather than editing package.json, so the manifest and the lockfile always
 * agree. Dependencies and dev dependencies are a command each: when the second
 * fails, what the first added stays, and the error names only what is left.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { GraftError } from "@usegraft/contracts";
import type { Framework } from "./registry";
import { VERSION } from "./version";

const MANAGERS = ["pnpm", "yarn", "bun", "npm"] as const;
export type PackageManager = (typeof MANAGERS)[number];

/** The package manager that ran us (`npm create`, `pnpm create`, …), else npm. */
export function callingPackageManager(): PackageManager {
  const agent = process.env.npm_config_user_agent ?? "";
  return MANAGERS.find((manager) => agent.startsWith(manager)) ?? "npm";
}

const LOCKFILES: ReadonlyArray<readonly [file: string, manager: PackageManager]> = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
];

/** The package manager a project uses: its lockfile's, here or in a workspace above, else the caller's. */
export function projectPackageManager(projectDir: string): PackageManager {
  let dir = resolve(projectDir);
  for (;;) {
    for (const [file, manager] of LOCKFILES) if (existsSync(join(dir, file))) return manager;
    const parent = dirname(dir);
    // A repository's root is as far as its workspace can reach.
    if (parent === dir || existsSync(join(dir, ".git"))) return callingPackageManager();
    dir = parent;
  }
}

/** The dependency that says a project is a site in this framework. Nuxt first: it also brings Vue's and Vite's. */
const FRAMEWORK_DEPENDENCY: ReadonlyArray<readonly [dependency: string, framework: Framework]> = [
  ["nuxt", "nuxt"],
  ["next", "next"],
  ["@sveltejs/kit", "sveltekit"],
  ["astro", "astro"],
  ["@tanstack/react-start", "tanstack-start"],
  ["@react-router/dev", "react-router"],
];

export interface MissingPackages {
  dependencies: string[];
  devDependencies: string[];
}

/** Every package a package.json names, or undefined when there is none to read. */
function installedNames(projectDir: string): Set<string> | undefined {
  let pkg: unknown;
  try {
    pkg = JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
  if (!pkg || typeof pkg !== "object") return undefined;
  const names = new Set<string>();
  for (const [field, value] of Object.entries(pkg)) {
    if (!/^(d|devD|peerD|optionalD)ependencies$/.test(field)) continue;
    if (value && typeof value === "object") for (const name of Object.keys(value)) names.add(name);
  }
  return names;
}

/**
 * The Graft packages a project still needs, or undefined when it has no
 * package.json to add them to. The CLI is always one: it is what
 * `npx graft` and the MCP server run. `runtime` adds what the site reads
 * content with: core, db, and the package for its framework.
 */
export function missingPackages(
  projectDir: string,
  options: { runtime: boolean },
): MissingPackages | undefined {
  const names = installedNames(projectDir);
  if (!names) return undefined;
  const framework = FRAMEWORK_DEPENDENCY.find(([dependency]) => names.has(dependency))?.[1];
  const runtime = options.runtime
    ? ["@usegraft/core", "@usegraft/db", ...(framework ? [`@usegraft/sdk-${framework}`] : [])]
    : [];
  return {
    dependencies: runtime.filter((name) => !names.has(name)),
    devDependencies: ["@usegraft/cli"].filter((name) => !names.has(name)),
  };
}

/**
 * How a project's own CLI is installed, which is what an agent runs and reads:
 * "ready", "outdated" (from before packages carried their docs), "missing", or
 * "pnp" (Yarn Plug'n'Play, which has no node_modules for either).
 */
export type InstalledCli = "ready" | "outdated" | "missing" | "pnp";

/**
 * It looks in node_modules here and in each folder above, for a workspace, and
 * not with `require.resolve`: pnpm sets NODE_PATH, which would find the CLI
 * that is running when the project has none.
 */
export function installedCli(projectDir: string): InstalledCli {
  for (let dir = resolve(projectDir); ; dir = dirname(dir)) {
    const cli = join(dir, "node_modules", "@usegraft", "cli");
    if (existsSync(join(cli, "package.json"))) {
      return existsSync(join(cli, "docs", "index.md")) ? "ready" : "outdated";
    }
    if (existsSync(join(dir, ".pnp.cjs"))) return "pnp";
    if (dir === dirname(dir)) return "missing";
  }
}

/** What stops an agent from using the installed CLI and its docs, and what to do; undefined when nothing does. */
export function installedCliProblem(projectDir: string): string | undefined {
  switch (installedCli(projectDir)) {
    case "ready":
      return undefined;
    case "outdated":
      return "The Graft packages installed here don't have their docs yet. Upgrade them together, then your agent can read them: https://graft.page/docs/upgrading";
    case "missing":
      return `The Graft CLI isn't installed here yet, and your agent needs it to start the MCP server and read the docs. Run \`${projectPackageManager(projectDir)} install\`.`;
    case "pnp":
      return "Yarn Plug'n'Play has no node_modules folder, so your agent can't start the MCP server or read the installed docs. Put `nodeLinker: node-modules` in .yarnrc.yml, then run `yarn install`.";
  }
}

/** The commands that add the missing packages at this CLI's version, in order. */
export function addCommands(
  projectDir: string,
  missing: MissingPackages,
  manager: PackageManager = projectPackageManager(projectDir),
): string[][] {
  const add = manager === "npm" ? ["npm", "install"] : [manager, "add"];
  // pnpm refuses to add to a workspace's root unless told it is meant.
  if (manager === "pnpm" && existsSync(join(projectDir, "pnpm-workspace.yaml"))) add.push("-w");
  const versioned = (names: string[]) => names.map((name) => `${name}@${VERSION}`);
  return [
    ...(missing.dependencies.length ? [[...add, ...versioned(missing.dependencies)]] : []),
    ...(missing.devDependencies.length
      ? [[...add, "-D", ...versioned(missing.devDependencies)]]
      : []),
  ];
}

export type RunCommand = (command: readonly string[], cwd: string) => number | null;

const runInTerminal: RunCommand = ([file = "", ...args], cwd) =>
  // stdout is the command's own answer under --json, so an installer's goes to stderr.
  spawnSync(file, args, { cwd, stdio: ["inherit", 2, 2], shell: process.platform === "win32" })
    .status;

/** Add the missing packages. Throws with the command to run when one fails. */
export function addPackages(
  projectDir: string,
  missing: MissingPackages,
  run: RunCommand = runInTerminal,
): void {
  const commands = addCommands(projectDir, missing);
  for (const [done, command] of commands.entries()) {
    if (run(command, projectDir) === 0) continue;
    const left = commands.slice(done).map((each) => `\`${each.join(" ")}\``);
    throw new GraftError({
      code: "COMMIT_FAILED",
      message: `\`${command.join(" ")}\` failed in ${projectDir}. Graft's files are written, but its packages are not all installed.`,
      fix: `Run ${left.join(", then ")} in that folder to see why, then \`npx @usegraft/cli doctor\` for the rest of the setup.`,
      details: { command },
    });
  }
}
