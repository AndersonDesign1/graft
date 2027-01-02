/**
 * graft agents — give a project that already has Graft what a new one starts
 * with: the CLI as a dev dependency, its MCP server in each agent's config, and
 * the block in AGENTS.md that points at the installed docs.
 */
import { existsSync } from "node:fs";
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

/**
 * Whether the project's own CLI is installed and has no docs/. It looks in
 * node_modules here and in each folder above, for a workspace, and not with
 * `require.resolve`: pnpm sets NODE_PATH, which would find the CLI that is
 * running when the project has none.
 */
function lacksDocs(projectDir: string): boolean {
  for (let dir = projectDir; ; dir = dirname(dir)) {
    const cli = join(dir, "node_modules", "@usegraft", "cli");
    if (existsSync(join(cli, "package.json"))) return !existsSync(join(cli, "docs", "index.md"));
    if (dir === dirname(dir)) return false;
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
