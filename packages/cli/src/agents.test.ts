/**
 * The agent files go into projects that already have their own, so most of
 * this is about what setup must not do: lose a server, a note or a comment,
 * write twice, or follow a link out of the project.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AGENT_RULES, agentLines, newAgentFiles, setUpAgents } from "./agents";
import { agentsCommand } from "./commands/agents";

let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "graft-agents-"));
  dir = join(root, "app");
  mkdirSync(dir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const read = (path: string): string => readFileSync(join(dir, path), "utf8");
const write = (path: string, text: string): void => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const stateOf = (path: string) => setUpAgents(dir).find((file) => file.path === path);

describe("setUpAgents in a project with no agent files", () => {
  it("writes the config each agent reads", () => {
    expect(setUpAgents(dir).map(({ path, state }) => [path, state])).toEqual([
      ["AGENTS.md", "created"],
      ["CLAUDE.md", "created"],
      [".mcp.json", "created"],
      [".cursor/mcp.json", "created"],
      [".vscode/mcp.json", "created"],
      [".codex/config.toml", "created"],
    ]);
    const server = { command: "npx", args: ["--no", "graft", "mcp"] };
    expect(JSON.parse(read(".mcp.json"))).toEqual({ mcpServers: { graft: server } });
    expect(JSON.parse(read(".cursor/mcp.json"))).toEqual({ mcpServers: { graft: server } });
    expect(JSON.parse(read(".vscode/mcp.json"))).toEqual({
      servers: { graft: { type: "stdio", ...server } },
    });
    expect(read(".codex/config.toml")).toBe(
      '[mcp_servers.graft]\ncommand = "npx"\nargs = ["--no", "graft", "mcp"]\n',
    );
    expect(read("CLAUDE.md")).toBe("@AGENTS.md\n");
    expect(read("AGENTS.md")).toContain("node_modules/@usegraft/cli/docs/index.md");
  });

  it("changes nothing the second time", () => {
    setUpAgents(dir);
    const before = Object.keys(newAgentFiles()).map(read);
    const again = setUpAgents(dir);
    expect(again.every((file) => file.state === "unchanged")).toBe(true);
    expect(agentLines(again)).toEqual([]);
    expect(Object.keys(newAgentFiles()).map(read)).toEqual(before);
  });
});

describe("AGENTS.md and CLAUDE.md that are already there", () => {
  it("keeps what they say and adds the block after it", () => {
    write("AGENTS.md", "# My app\n\nUse tabs.");
    expect(stateOf("AGENTS.md")?.state).toBe("updated");
    expect(read("AGENTS.md")).toBe(`# My app\n\nUse tabs.\n\n${AGENT_RULES}\n`);
  });

  it("replaces only an older block, wherever it sits", () => {
    write(
      "AGENTS.md",
      "# Top\n\n<!-- BEGIN:graft-agent-rules -->\nold words\n<!-- END:graft-agent-rules -->\n\n# Bottom\n",
    );
    expect(stateOf("AGENTS.md")?.state).toBe("updated");
    expect(read("AGENTS.md")).toBe(`# Top\n\n${AGENT_RULES}\n\n# Bottom\n`);
  });

  it("keeps Windows line endings", () => {
    write("AGENTS.md", "# My app\r\n");
    setUpAgents(dir);
    expect(read("AGENTS.md").replaceAll("\r\n", "")).not.toContain("\n");
    expect(stateOf("AGENTS.md")?.state).toBe("unchanged");
  });

  it("leaves a file alone when one marker was deleted", () => {
    const broken = "<!-- BEGIN:graft-agent-rules -->\nmine now\n";
    write("AGENTS.md", broken);
    expect(stateOf("AGENTS.md")).toMatchObject({ state: "skipped" });
    expect(read("AGENTS.md")).toBe(broken);
  });

  it("leaves a CLAUDE.md that imports AGENTS.md, and gives any other its own block", () => {
    write("CLAUDE.md", "@AGENTS.md\n\nUse plan mode.\n");
    expect(stateOf("CLAUDE.md")?.state).toBe("unchanged");
    write("CLAUDE.md", "See AGENTS.md.\n");
    expect(stateOf("CLAUDE.md")?.state).toBe("updated");
    expect(read("CLAUDE.md")).toBe(`See AGENTS.md.\n\n${AGENT_RULES}\n`);
  });

  it("writes one block when CLAUDE.md links to AGENTS.md", () => {
    write("AGENTS.md", "# My app\n");
    symlinkSync("AGENTS.md", join(dir, "CLAUDE.md"));
    setUpAgents(dir);
    expect(read("AGENTS.md").split("BEGIN:graft-agent-rules")).toHaveLength(2);
  });
});

describe("MCP configs that are already there", () => {
  it("adds the server beside the others, in the file's own indent", () => {
    write(
      ".mcp.json",
      '{\n    "mcpServers": {\n        "other": { "url": "https://x.example/mcp", "type": "http" }\n    },\n    "extra": 1\n}\n',
    );
    expect(stateOf(".mcp.json")?.state).toBe("updated");
    expect(JSON.parse(read(".mcp.json"))).toEqual({
      mcpServers: {
        other: { url: "https://x.example/mcp", type: "http" },
        graft: { command: "npx", args: ["--no", "graft", "mcp"] },
      },
      extra: 1,
    });
    expect(read(".mcp.json")).toContain('\n    "mcpServers"');
  });

  it("keeps a graft server someone set up their own way", () => {
    const own = '{"mcpServers":{"graft":{"command":"npx","args":["graft","mcp","--branch","x"]}}}';
    write(".cursor/mcp.json", own);
    expect(stateOf(".cursor/mcp.json")?.state).toBe("unchanged");
    expect(read(".cursor/mcp.json")).toBe(own);
  });

  it("leaves a file with comments alone and says what to add", () => {
    const commented = '{\n  // ours\n  "servers": {}\n}\n';
    write(".vscode/mcp.json", commented);
    const file = stateOf(".vscode/mcp.json");
    expect(file?.state).toBe("skipped");
    expect(file?.note).toContain('"graft": {"type":"stdio"');
    expect(read(".vscode/mcp.json")).toBe(commented);
  });

  it.each(['{"mcpServers":[]}', "[]", '{"mcpServers":"x"}', "null"])(
    "leaves %s alone, which has nowhere to add a server",
    (text) => {
      write(".mcp.json", text);
      expect(stateOf(".mcp.json")?.state).toBe("skipped");
      expect(read(".mcp.json")).toBe(text);
    },
  );

  it("adds a table to Codex's config, once", () => {
    write(".codex/config.toml", 'model = "x"\n\n[mcp_servers.other]\ncommand = "y"');
    expect(stateOf(".codex/config.toml")?.state).toBe("updated");
    expect(read(".codex/config.toml")).toBe(
      'model = "x"\n\n[mcp_servers.other]\ncommand = "y"\n\n[mcp_servers.graft]\ncommand = "npx"\nargs = ["--no", "graft", "mcp"]\n',
    );
    expect(stateOf(".codex/config.toml")?.state).toBe("unchanged");
  });

  it("adds it beside a graft key that is about something else", () => {
    const own = 'graft = "mine"\n\n[tools]\ngraft = true\n';
    write(".codex/config.toml", own);
    expect(stateOf(".codex/config.toml")?.state).toBe("updated");
    expect(read(".codex/config.toml").startsWith(own)).toBe(true);
  });

  it.each([
    'mcp_servers = { other = { command = "y" } }\n',
    'mcp_servers.graft.command = "y"\n',
    '[mcp_servers]\ngraft = { command = "y" }\n',
  ])("leaves a Codex config that defines servers inline alone: %s", (text) => {
    write(".codex/config.toml", text);
    expect(stateOf(".codex/config.toml")?.state).toBe("skipped");
    expect(read(".codex/config.toml")).toBe(text);
  });
});

describe("links out of the project", () => {
  it("never writes through one, to a file, a folder or nothing", () => {
    const shared = join(root, "shared");
    mkdirSync(shared);
    writeFileSync(join(shared, "AGENTS.md"), "# Everyone's\n");
    symlinkSync(join(shared, "AGENTS.md"), join(dir, "AGENTS.md"));
    symlinkSync(shared, join(dir, ".cursor"));
    symlinkSync(join(shared, "missing.json"), join(dir, ".mcp.json"));
    const states = Object.fromEntries(setUpAgents(dir).map((file) => [file.path, file.state]));
    expect(states).toMatchObject({
      "AGENTS.md": "skipped",
      ".cursor/mcp.json": "skipped",
      ".mcp.json": "skipped",
      ".vscode/mcp.json": "created",
    });
    expect(readFileSync(join(shared, "AGENTS.md"), "utf8")).toBe("# Everyone's\n");
    expect(existsSync(join(shared, "mcp.json"))).toBe(false);
    expect(existsSync(join(shared, "missing.json"))).toBe(false);
  });
});

describe("something else where a file would go", () => {
  it("skips that file and still writes the others", () => {
    write(".cursor", "a file, not a folder\n");
    mkdirSync(join(dir, ".mcp.json"));
    const files = setUpAgents(dir);
    const states = Object.fromEntries(files.map((file) => [file.path, file.state]));
    expect(states).toMatchObject({
      "AGENTS.md": "created",
      ".cursor/mcp.json": "skipped",
      ".mcp.json": "skipped",
      ".vscode/mcp.json": "created",
      ".codex/config.toml": "created",
    });
    for (const file of files)
      if (file.state === "skipped") expect(file.note).toContain("left alone");
  });
});

describe("the block's commands", () => {
  it("never let npx fetch another package named graft", () => {
    expect(AGENT_RULES).not.toMatch(/npx graft/);
  });
});

describe("graft agents", () => {
  it("says when the installed packages are from before they carried docs", () => {
    write("graft.config.ts", "");
    write("package.json", '{"devDependencies":{"@usegraft/cli":"1.0.0"}}');
    // Nothing installed yet: there is nothing to call old.
    expect(agentsCommand({ cwd: dir }).outdated).toBe(false);
    write("node_modules/@usegraft/cli/package.json", '{"name":"@usegraft/cli"}');
    expect(agentsCommand({ cwd: dir }).outdated).toBe(true);
    write("node_modules/@usegraft/cli/docs/index.md", "");
    expect(agentsCommand({ cwd: dir })).toMatchObject({
      outdated: false,
      missing: { dependencies: [], devDependencies: [] },
    });
  });
});
