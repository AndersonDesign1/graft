/**
 * graft agents — give a project that already has Graft what a new one starts
 * with: the CLI as a dev dependency, its MCP server in each agent's config, and
 * the block in AGENTS.md that points at the installed docs.
 */
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { setUpAgents, type AgentFile } from "../agents";
import { findConfig } from "../config";
import { missingPackages, type MissingPackages } from "../packages";

export interface AgentsResult {
  projectDir: string;
  files: AgentFile[];
  /** The CLI, when package.json does not name it; undefined with no package.json. */
  missing: MissingPackages | undefined;
  /**
   * True when the CLI this project has installed is from before packages
   * carried their docs, so the AGENTS.md block points at files it lacks.
   */
  outdated: boolean;
}

/** Whether the project's own CLI is installed and has no docs/. Found as Node finds it, so a workspace's counts. */
function lacksDocs(projectDir: string): boolean {
  try {
    const manifest = createRequire(join(projectDir, "package.json")).resolve(
      "@usegraft/cli/package.json",
    );
    return !existsSync(join(dirname(manifest), "docs", "index.md"));
  } catch {
    return false;
  }
}

export function agentsCommand(options: { cwd: string }): AgentsResult {
  const projectDir = dirname(findConfig(options.cwd));
  return {
    projectDir,
    files: setUpAgents(projectDir),
    missing: missingPackages(projectDir, { runtime: false }),
    outdated: lacksDocs(projectDir),
  };
}
