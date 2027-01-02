import { describe, expect, it } from "vitest";
import { showCheck } from "./commands/check";
import { HOME, home } from "./home";
import {
  COLOR,
  PLAIN,
  commandLine,
  count,
  flow,
  lookFor,
  pad,
  prose,
  took,
  withPlainLook,
} from "./look";
import { formatError } from "./output";
import { COMMANDS } from "./registry";
import { changeLines, showCompile } from "./report";

/** The colors as words, so an expectation says what a person sees. */
const NAMES: Record<string, string> = {
  "1": "strong",
  "2": "quiet",
  "31": "red",
  "32": "green",
  "33": "yellow",
  "35": "magenta",
  "36": "cyan",
  "1;31": "bold-red",
  "1;32": "bold-green",
  "1;33": "bold-yellow",
  "1;34": "blue",
};
// oxlint-disable-next-line no-control-regex -- color codes are what this reads
const CODES = /\u001b\[([\d;]+)m(.*?)\u001b\[0m/gs;
const seen = (text: string): string =>
  text.replace(CODES, (_all, code: string, inner: string) => `<${NAMES[code]}>${inner}</>`);

describe("lookFor", () => {
  it("is plain unless a person is at a terminal that shows color", () => {
    expect(lookFor({ isTTY: true }, {})).toBe(COLOR);
    expect(lookFor({ isTTY: false }, {})).toBe(PLAIN);
    expect(lookFor({ isTTY: true }, { NO_COLOR: "1" })).toBe(PLAIN);
    expect(lookFor({ isTTY: true }, { TERM: "dumb" })).toBe(PLAIN);
    expect(lookFor({}, { FORCE_COLOR: "1" })).toBe(COLOR);
  });
});

describe("commandLine", () => {
  it("gives each part of a command its color", () => {
    expect(seen(commandLine(COLOR, "graft content get posts/launch --json"))).toBe(
      "<blue>graft</> <green>content</> <green>get</> posts/launch <cyan>--json</>",
    );
    expect(seen(commandLine(COLOR, "npx graft add <item>"))).toBe(
      "npx <blue>graft</> <green>add</> <quiet><item></>",
    );
    expect(seen(commandLine(COLOR, "graft api -X POST"))).toBe(
      "<blue>graft</> <green>api</> <cyan>-X</> POST",
    );
    expect(seen(commandLine(COLOR, "pnpm install"))).toBe("<strong>pnpm install</>");
  });

  it("changes nothing in plain text", () => {
    expect(commandLine(PLAIN, "graft dev --studio")).toBe("graft dev --studio");
    expect(prose(PLAIN, "Run `graft dev`.")).toBe("Run `graft dev`.");
  });
});

describe("flow", () => {
  it("breaks at the width, and never inside a command", () => {
    const text = `${"word ".repeat(14)}then run \`graft content import\` and look again at the result.`;
    const { columns } = process.stdout;
    process.stdout.columns = 50;
    const lines = flow(COLOR, text, "    ").split("\n");
    process.stdout.columns = columns;
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) {
      const shown = line.replace(CODES, (_all, _code, inner: string) => inner);
      expect(shown.startsWith("    ")).toBe(true);
      expect(shown.length).toBeLessThanOrEqual(50);
    }
    expect(seen(lines.join(" "))).toContain("<blue>graft</> <green>content</> <green>import</>");
  });
});

describe("withPlainLook", () => {
  it("turns color off for what --json leaves on stderr", async () => {
    const inside = await withPlainLook(async () => {
      await new Promise((done) => setImmediate(done));
      return lookFor({ isTTY: true }, {});
    });
    expect(inside).toBe(PLAIN);
    expect(lookFor({ isTTY: true }, {})).toBe(COLOR);
  });
});

describe("words", () => {
  it("counts and times the way a person says them", () => {
    expect([count(1, "document"), count(2, "match", "matches")]).toEqual([
      "1 document",
      "2 matches",
    ]);
    expect([took(0.2), took(84.4), took(1234)]).toEqual(["1 ms", "84 ms", "1.2 s"]);
    expect(pad("ab", 4, COLOR.path)).toBe(`${COLOR.path("ab")}  `);
  });
});

describe("home", () => {
  it("names only commands that exist, and lines them up", () => {
    const names = HOME.flatMap((group) => group.rows.map((row) => row.command));
    for (const name of names) {
      expect(
        COMMANDS.some((spec) => spec.path[0] === name),
        name,
      ).toBe(true);
    }
    const lines = home(PLAIN, "1.0.0").split("\n");
    const starts = HOME.flatMap((group) =>
      group.rows.map((row) => lines.find((line) => line.endsWith(row.does))?.indexOf(row.does)),
    );
    expect(new Set(starts)).toEqual(new Set([22]));
  });

  it("draws the mark in the terminal's own text color, beside the name", () => {
    const rows = home(COLOR, "1.0.0", true).split("\n").slice(1, 5);
    // Swapping the two colors is the only code in the mark: no color of its own.
    const codes = [...rows.join("").matchAll(CODES)].map(([, code]) => code);
    expect(codes).toEqual(["7", "7", "7", "1", "2", "2"]);
    const shown = rows.map((row) => row.replace(CODES, (_all, _code, inner: string) => inner));
    expect(shown).toEqual([
      "  ▐██████▂",
      "  ▐███▃▅▄▖  graft 1.0.0",
      "  ▝▀▃▅███▌  The agent-native CMS",
      "  ▆██████▌",
    ]);
  });

  it("leaves the mark out where blocks can't be drawn, and in plain output", () => {
    for (const text of [home(COLOR, "1.0.0", false), home(PLAIN, "1.0.0", true)]) {
      const shown = text.replace(CODES, (_all, _code, inner: string) => inner);
      expect(shown.split("\n").slice(1, 3)).toEqual(["  graft 1.0.0", "  The agent-native CMS"]);
      expect(shown).not.toMatch(/[▀-▟]/);
    }
  });
});

describe("formatError", () => {
  it("says what happened, what to do, and the code to look up", () => {
    const text = formatError(COLOR, {
      code: "CONFIG_NOT_FOUND",
      message: "No config here.",
      fix: "Run `graft init`.",
      details: { cwd: "/x" },
    });
    expect(seen(text)).toBe(
      "\n  <bold-red>✗</> <strong>No config here.</>\n    Run <blue>graft</> <green>init</>.\n\n" +
        "    <blue>graft</> <green>explain</> CONFIG_NOT_FOUND\n",
    );
  });

  it("marks an approval as a step to take, and starts a usage error as a sentence", () => {
    const approval = { code: "DESTRUCTIVE_OP_REQUIRES_APPROVAL", message: "A person decides." };
    expect(seen(formatError(COLOR, approval))).toContain("<bold-yellow>!</>");
    const usage = { code: "USAGE_INVALID", message: 'unknown command "x".' };
    expect(seen(formatError(COLOR, usage))).toBe(
      '\n  <bold-red>✗</> <strong>Unknown command "x".</>\n',
    );
  });

  it("keeps a token and a control character out, as plain errors do", () => {
    const text = formatError(COLOR, {
      code: "TOKEN_INVALID",
      message: "graft_at_abc123DEF456 \u001b[2Jfailed",
    });
    expect(text).not.toContain("DEF456");
    expect(text).not.toContain("\u001b[2J");
  });
});

describe("showCompile", () => {
  const result = (added: string[], changed: string[] = []) => ({
    count: 50 + added.length + changed.length,
    docs: [],
    gitSha: null,
    changes: { added, changed, removed: [], unchanged: 50 },
  });

  it("lists what changed, then says it worked", () => {
    expect(seen(showCompile(COLOR, result(["docs/new"], ["docs/cli"]), 84))).toBe(
      "\n  <green>+</> <magenta>docs/new</>\n  <yellow>~</> <magenta>docs/cli</>\n\n" +
        "  <bold-green>✓</> <strong>52 documents ready</> <quiet>in 84 ms</>\n" +
        "  <quiet>1 added, 1 changed, 50 unchanged</>\n",
    );
    expect(seen(showCompile(COLOR, result([]), 84))).toContain("<quiet>Nothing changed</>");
  });

  it("shows a file name that holds an escape sequence without obeying it", () => {
    const [line = ""] = changeLines(COLOR, result(["docs/\u001b[2Jgone"]).changes);
    expect(line).toContain("docs/\uFFFD[2Jgone");
    expect(changeLines(COLOR, result(["docs/two\n\tlines"]).changes)[0]).toContain(
      "docs/two lines",
    );
    const check = {
      documents: 1,
      problems: [
        { code: "X", message: "content/\u001b[2J.mdx is wrong", fix: "Rename \u001b[2J." },
      ],
    };
    expect(showCheck(COLOR, check, 1)).not.toContain("\u001b[2J");
  });

  it("counts a long list instead of printing it all", () => {
    const many = Array.from({ length: 45 }, (_, n) => `docs/${n}`);
    const lines = changeLines(PLAIN, result(many).changes);
    expect(lines).toHaveLength(21);
    expect(lines.at(-1)).toBe("and 25 more");
  });
});
