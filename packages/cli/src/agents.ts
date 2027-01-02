/**
 * What a coding agent needs in a Graft project, as files: the MCP server in
 * each client's own config, and a block in AGENTS.md that points at the docs
 * installed with the packages.
 *
 * `graft create` writes them into a new site; `graft init` and `graft agents`
 * add them to a project that may have its own. Those files are the person's:
 * an entry is added beside what is there, only the marked block is ever
 * rewritten, and a file that can't be added to safely is left alone and
 * reported with what to paste.
 */
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { PLAIN, prose, type Look } from "./look";

const BEGIN = "<!-- BEGIN:graft-agent-rules -->";
const END = "<!-- END:graft-agent-rules -->";

/**
 * The block says nothing that goes stale: it names where the installed docs
 * are, and those change with the packages.
 */
export const AGENT_RULES = `${BEGIN}

## Graft

This project's content is managed by Graft. Read the docs installed with it before you write Graft code: they match this project's version, and what you remember or find online may not.

- \`node_modules/@usegraft/cli/docs/index.md\` lists every page. It links to your framework's guide, which comes with that framework's package. The paths start from this file's folder; in a workspace, \`node_modules\` can be in a folder above it.
- The \`graft\` MCP server reads and writes the content. Call \`describe_schema\` before you write any. Without it, \`npx --no graft content\` and \`npx --no graft schema\` do the same from a terminal.
- \`npx --no graft check\` checks every content file, and \`npx --no graft doctor\` says what is set up and what to do next. \`--no\` runs the CLI installed here, or stops: if it does, install this project's packages first.
- Every Graft error has a \`fix\`. Do what it says, then try again.

\`npx --no graft agents\` writes this block again. Keep your own notes outside the markers.

${END}`;

/**
 * `--no` makes npx run the project's own CLI or fail. Without it, a project
 * that has not been installed yet gets an unrelated npm package named graft.
 */
const COMMAND = { command: "npx", args: ["--no", "graft", "mcp"] } as const;

/** The JSON configs, by path: the key their servers live under, and Graft's entry. */
const JSON_CONFIGS = {
  ".mcp.json": { agent: "Claude Code", key: "mcpServers", entry: COMMAND },
  ".cursor/mcp.json": { agent: "Cursor", key: "mcpServers", entry: COMMAND },
  ".vscode/mcp.json": {
    agent: "VS Code",
    key: "servers",
    entry: { type: "stdio", ...COMMAND },
  },
} as const;

const CODEX_CONFIG = ".codex/config.toml";
const CODEX_ENTRY = `[mcp_servers.graft]
command = "npx"
args = ["--no", "graft", "mcp"]
`;

/** CLAUDE.md in a project that has none: Claude Code reads AGENTS.md through it. */
const CLAUDE_MD = "@AGENTS.md\n";

export interface AgentFile {
  /** Relative to the project. */
  path: string;
  state: "created" | "updated" | "unchanged" | "skipped";
  /** Why it was skipped, and what to add by hand. */
  note?: string;
}

const json = (value: unknown, indent: string = "  "): string => JSON.stringify(value, null, indent);

/** Every agent file for a project that has none, by path. AGENTS.md is the caller's. */
export function newAgentFiles(): Record<string, string> {
  const files: Record<string, string> = { "CLAUDE.md": CLAUDE_MD, [CODEX_CONFIG]: CODEX_ENTRY };
  for (const [path, { key, entry }] of Object.entries(JSON_CONFIGS)) {
    files[path] = `${json({ [key]: { graft: entry } })}\n`;
  }
  return files;
}

type Edit = { text: string } | { note: string } | "unchanged";

/** Put the block into a Markdown file, replacing only an earlier copy of it. */
function withRules(current: string): Edit {
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const block = AGENT_RULES.replaceAll("\n", eol);
  const start = current.indexOf(BEGIN);
  const end = current.indexOf(END);
  if (start === -1 && end === -1) {
    const gap = current === "" ? "" : current.endsWith("\n") ? eol : eol + eol;
    return { text: `${current}${gap}${block}${eol}` };
  }
  if (start === -1 || end < start) {
    return {
      note: `One of its two graft-agent-rules markers is missing. Delete the other, then run \`graft agents\`.`,
    };
  }
  const text = current.slice(0, start) + block + current.slice(end + END.length);
  return text === current ? "unchanged" : { text };
}

/** CLAUDE.md that imports AGENTS.md already has the block; any other gets its own copy. */
function withClaudeRules(current: string): Edit {
  if (/(^|\s)@(\.\/)?AGENTS\.md(?!\w)/m.test(current) && !current.includes(BEGIN)) {
    return "unchanged";
  }
  return withRules(current);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Add Graft's server to a JSON config, keeping every other key and the indent. */
function withServer(current: string, path: keyof typeof JSON_CONFIGS): Edit {
  const { key, entry } = JSON_CONFIGS[path];
  const byHand = `Add \`"graft": ${JSON.stringify(entry)}\` under "${key}" by hand.`;
  let config: unknown;
  try {
    config = current.trim() === "" ? {} : JSON.parse(current);
  } catch {
    return { note: `It isn't plain JSON (it may have comments), so it was left alone. ${byHand}` };
  }
  const servers = isRecord(config) ? (config[key] ?? {}) : undefined;
  if (!isRecord(config) || !isRecord(servers)) {
    return { note: `Its "${key}" isn't an object, so it was left alone. ${byHand}` };
  }
  if ("graft" in servers) return "unchanged";
  const indent = /^[ \t]+(?=")/m.exec(current)?.[0] ?? "  ";
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const text = json({ ...config, [key]: { ...servers, graft: entry } }, indent);
  return { text: `${text}\n`.replaceAll("\n", eol) };
}

/**
 * Whether a TOML file defines `mcp_servers` without a table of its own for each
 * server: `mcp_servers = { … }` or `mcp_servers.graft.command = …` above every
 * table, or `graft = { … }` under `[mcp_servers]`. TOML refuses to define the
 * same server again. A `graft` key anywhere else is the person's own.
 */
function definesServersInline(toml: string): boolean {
  let table = "";
  return toml.split("\n").some((line) => {
    const header = /^\s*\[+\s*([^\]]+?)\s*\]/.exec(line)?.[1];
    if (header !== undefined) {
      table = header.replaceAll(/["'\s]/g, "");
      return false;
    }
    const key = /^\s*["']?([\w-]+)["']?\s*[.=]/.exec(line)?.[1];
    return table === "" ? key === "mcp_servers" : table === "mcp_servers" && key === "graft";
  });
}

/** Add Graft's table to Codex's config. A new table at the end of a TOML file is its own. */
function withCodexServer(current: string): Edit {
  if (/^\s*\[\s*["']?mcp_servers["']?\s*\.\s*["']?graft["']?\s*\]/m.test(current)) {
    return "unchanged";
  }
  if (definesServersInline(current)) {
    return {
      note: `It defines mcp_servers inline, so it was left alone. If graft isn't there, add it by hand: command "npx", args ["--no", "graft", "mcp"].`,
    };
  }
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const gap = current === "" ? "" : current.endsWith("\n") ? eol : eol + eol;
  return { text: `${current}${gap}${CODEX_ENTRY.replaceAll("\n", eol)}` };
}

/**
 * Whether writing `path` would land outside the project, through a link to a
 * file or folder someone shares between projects.
 */
function leavesProject(projectDir: string, path: string): boolean {
  const root = realpathSync(projectDir);
  let at = root;
  for (const part of path.split("/")) {
    at = join(at, part);
    if (!lstatSync(at, { throwIfNoEntry: false })) return false;
    try {
      const real = realpathSync(at);
      if (real !== root && !real.startsWith(root + sep)) return true;
    } catch {
      // A link to nothing: a write would create whatever it points at.
      return true;
    }
  }
  return false;
}

/** What can stand in the way of one file, and never stops the others from being written. */
const BLOCKED: Record<string, string> = {
  EISDIR: "There is a folder with that name, so it was left alone.",
  ENOTDIR: "There is a file where its folder would go, so it was left alone.",
  EACCES: "This account isn't allowed to change it, so it was left alone.",
  EPERM: "This account isn't allowed to change it, so it was left alone.",
  EROFS: "It is on a read-only disk, so it was left alone.",
};

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    // SAFETY: a read failure is a Node system error; anything else has no `code`.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Write or add to every agent file in a project. Running it again changes
 * nothing, or brings an older block up to date.
 */
export function setUpAgents(targetDir: string): AgentFile[] {
  const projectDir = resolve(targetDir);
  const fresh = newAgentFiles();
  const edits: Array<[path: string, edit: (current: string) => Edit]> = [
    // First, so a CLAUDE.md that links to it finds the block already there.
    ["AGENTS.md", withRules],
    ["CLAUDE.md", withClaudeRules],
    [".mcp.json", (current) => withServer(current, ".mcp.json")],
    [".cursor/mcp.json", (current) => withServer(current, ".cursor/mcp.json")],
    [".vscode/mcp.json", (current) => withServer(current, ".vscode/mcp.json")],
    [CODEX_CONFIG, withCodexServer],
  ];
  const setUp = ([path, edit]: (typeof edits)[number]): AgentFile => {
    if (leavesProject(projectDir, path)) {
      return {
        path,
        state: "skipped",
        note: "It links to a file outside this project, so it was left alone.",
      };
    }
    const target = join(projectDir, path);
    const current = readText(target);
    if (current === undefined) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, fresh[path] ?? `${AGENT_RULES}\n`, "utf8");
      return { path, state: "created" };
    }
    const result = edit(current);
    if (result === "unchanged") return { path, state: "unchanged" };
    if ("note" in result) return { path, state: "skipped", note: result.note };
    writeFileSync(target, result.text, "utf8");
    return { path, state: "updated" };
  };
  return edits.map((each): AgentFile => {
    try {
      return setUp(each);
    } catch (error) {
      // SAFETY: a file system failure is a Node system error; anything else has no `code`.
      const note = BLOCKED[(error as NodeJS.ErrnoException).code ?? ""];
      if (!note) throw error;
      return { path: each[0], state: "skipped", note };
    }
  });
}

/** What to print: each file that changed, and each that needs a person. */
export function agentLines(files: readonly AgentFile[], look: Look = PLAIN): string[] {
  const color = { created: look.added, updated: look.changed };
  return files.flatMap((file) => {
    if (file.state === "unchanged") return [];
    if (file.state === "skipped") {
      return [`  ${look.warn} skipped ${look.path(file.path)}: ${prose(look, file.note ?? "")}`];
    }
    return [`  ${color[file.state](file.state)} ${file.path}`];
  });
}
