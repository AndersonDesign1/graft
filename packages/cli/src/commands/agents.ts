/**
 * graft agents — give a project that already has Graft what a new one starts
 * with: the CLI as a dev dependency, its MCP server in each agent's config, and
 * the block in AGENTS.md that points at the installed docs.
 */
import { dirname } from "node:path";
import { setUpAgents, type AgentFile } from "../agents";
import { findConfig } from "../config";
import { missingPackages, type MissingPackages } from "../packages";

export interface AgentsResult {
  projectDir: string;
  files: AgentFile[];
  /** The CLI, when package.json does not name it; undefined with no package.json. */
  missing: MissingPackages | undefined;
}

export function agentsCommand(options: { cwd: string }): AgentsResult {
  const projectDir = dirname(findConfig(options.cwd));
  return {
    projectDir,
    files: setUpAgents(projectDir),
    missing: missingPackages(projectDir, { runtime: false }),
  };
}
