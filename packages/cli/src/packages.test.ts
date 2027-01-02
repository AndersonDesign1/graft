import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GraftError } from "@usegraft/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addCommands,
  addPackages,
  installedCli,
  installedCliProblem,
  missingPackages,
  projectPackageManager,
  type MissingPackages,
} from "./packages";
import { SITE_FRAMEWORKS } from "./registry";
import { VERSION } from "./version";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graft-packages-"));
  // A repository of its own, so no lockfile above the temp folder counts.
  mkdirSync(join(dir, ".git"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const manifest = (
  value: Partial<Record<"dependencies" | "devDependencies", Record<string, string>>>,
): void => writeFileSync(join(dir, "package.json"), JSON.stringify(value));

describe("missingPackages", () => {
  it.each([
    ["next", "@usegraft/sdk-next"],
    ["nuxt", "@usegraft/sdk-nuxt"],
    ["@sveltejs/kit", "@usegraft/sdk-sveltekit"],
    ["astro", "@usegraft/sdk-astro"],
    ["@tanstack/react-start", "@usegraft/sdk-tanstack-start"],
    ["@react-router/dev", "@usegraft/sdk-react-router"],
  ])("finds the package for a site on %s", (dependency, sdk) => {
    manifest({ devDependencies: { [dependency]: "1.0.0", vite: "8.0.0" } });
    expect(missingPackages(dir, { runtime: true })).toEqual({
      dependencies: ["@usegraft/core", "@usegraft/db", sdk],
      devDependencies: ["@usegraft/cli"],
    });
  });

  it("names a package for every framework graft create makes", () => {
    const found = ["next", "nuxt", "@sveltejs/kit", "astro"]
      .concat("@tanstack/react-start", "@react-router/dev")
      .map((dependency) => {
        manifest({ dependencies: { [dependency]: "1.0.0" } });
        return missingPackages(dir, { runtime: true })?.dependencies.at(-1);
      });
    expect(found.sort()).toEqual(SITE_FRAMEWORKS.map((site) => site.package).sort());
  });

  it("asks only for what package.json does not name", () => {
    manifest({
      dependencies: { "@usegraft/core": "1", "@usegraft/db": "1" },
      devDependencies: { "@usegraft/cli": "1" },
    });
    expect(missingPackages(dir, { runtime: true })).toEqual({
      dependencies: [],
      devDependencies: [],
    });
  });

  it("asks for the CLI alone when only the agent setup needs it", () => {
    manifest({ dependencies: { next: "16.0.0" } });
    expect(missingPackages(dir, { runtime: false })).toEqual({
      dependencies: [],
      devDependencies: ["@usegraft/cli"],
    });
  });

  it("is undefined with no package.json to add to", () => {
    expect(missingPackages(dir, { runtime: true })).toBeUndefined();
  });
});

describe("projectPackageManager", () => {
  it.each([
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["bun.lock", "bun"],
    ["package-lock.json", "npm"],
  ])("reads %s, from a package inside the workspace too", (file, manager) => {
    writeFileSync(join(dir, file), "");
    const app = join(dir, "apps", "web");
    mkdirSync(app, { recursive: true });
    expect(projectPackageManager(dir)).toBe(manager);
    expect(projectPackageManager(app)).toBe(manager);
  });
});

describe("adding packages", () => {
  const missing: MissingPackages = {
    dependencies: ["@usegraft/core", "@usegraft/db"],
    devDependencies: ["@usegraft/cli"],
  };

  it("adds them at this CLI's version, with the project's package manager", () => {
    expect(addCommands(dir, missing, "npm")).toEqual([
      ["npm", "install", `@usegraft/core@${VERSION}`, `@usegraft/db@${VERSION}`],
      ["npm", "install", "-D", `@usegraft/cli@${VERSION}`],
    ]);
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    writeFileSync(join(dir, "pnpm-workspace.yaml"), "");
    expect(addCommands(dir, missing).map((command) => command.slice(0, 3))).toEqual([
      ["pnpm", "add", "-w"],
      ["pnpm", "add", "-w"],
    ]);
  });

  it("stops at a command that fails and names every one left to run", () => {
    writeFileSync(join(dir, "package-lock.json"), "");
    const ran: string[] = [];
    let error: unknown;
    try {
      addPackages(dir, missing, (command) => {
        ran.push(command.join(" "));
        return 1;
      });
    } catch (caught) {
      error = caught;
    }
    expect(ran).toHaveLength(1);
    expect(error).toBeInstanceOf(GraftError);
    // SAFETY: checked on the line above.
    const { fix } = error as GraftError;
    expect(fix).toContain(`npm install @usegraft/core@${VERSION}`);
    expect(fix).toContain(`npm install -D @usegraft/cli@${VERSION}`);
    // A bare `npx graft` can be an unrelated package while ours is not installed.
    expect(fix).toContain("npx @usegraft/cli doctor");
  });
});

describe("the installed CLI, which agents run and read", () => {
  const put = (path: string, text = ""): void => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };

  it("is missing, then outdated without its docs, then ready", () => {
    writeFileSync(join(dir, "pnpm-lock.yaml"), "");
    expect(installedCli(dir)).toBe("missing");
    expect(installedCliProblem(dir, { toInstall: false })).toContain("`pnpm install`");
    put("node_modules/@usegraft/cli/package.json", "{}");
    expect(installedCli(dir)).toBe("outdated");
    expect(installedCliProblem(dir, { toInstall: false })).toContain("/docs/upgrading");
    put("node_modules/@usegraft/cli/docs/index.md");
    expect(installedCli(dir)).toBe("ready");
    expect(installedCliProblem(dir, { toInstall: false })).toBeUndefined();
    // A package inside the workspace uses the one above it.
    mkdirSync(join(dir, "apps", "web"), { recursive: true });
    expect(installedCli(join(dir, "apps", "web"))).toBe("ready");
  });

  it("says what Yarn Plug'n'Play needs, which has no node_modules", () => {
    put(".pnp.cjs");
    expect(installedCli(dir)).toBe("pnp");
    expect(installedCliProblem(dir, { toInstall: false })).toContain("nodeLinker: node-modules");
  });

  it("leaves out only a missing CLI when the command to install it was just given", () => {
    expect(installedCliProblem(dir, { toInstall: true })).toBeUndefined();
    put(".pnp.cjs");
    expect(installedCliProblem(dir, { toInstall: true })).toContain("nodeLinker");
  });

  it("is outdated while the framework's package has no docs", () => {
    manifest({ dependencies: { next: "16.0.0" } });
    put("node_modules/@usegraft/cli/package.json", "{}");
    put("node_modules/@usegraft/cli/docs/index.md");
    put("node_modules/@usegraft/sdk-next/package.json", "{}");
    expect(installedCli(dir)).toBe("outdated");
    put("node_modules/@usegraft/sdk-next/docs/index.md");
    expect(installedCli(dir)).toBe("ready");
  });
});
