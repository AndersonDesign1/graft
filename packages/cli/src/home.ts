/**
 * What `graft` alone prints at a terminal: the commands a day's work uses, and
 * where the rest are. Piped, it stays the whole list, which is `graft --help`.
 */
import { commandLine, pad, type Look } from "./look";
import { drawsBlocks } from "./term";

/** A block drawn with the terminal's two colors swapped: what it leaves out is filled. */
const cut = (block: string): string => `\u001b[7m${block}\u001b[0m`;

/**
 * Graft's mark, the square cut once at 30 degrees, in the terminal's own text
 * color: light on a dark background and dark on a light one. Fitted to
 * graft-mark-bright.svg block by block. Four rows is the smallest size that
 * still reads as the mark, so a one-line heading has the name alone.
 */
const MARK = [
  `▐██████${cut("▂")}`,
  `▐███${cut("▃")}${cut("▅")}▄▖`,
  "▝▀▃▅███▌",
  "▆██████▌",
] as const;

/** The name, the version and what Graft is, beside the mark where it can be drawn. */
function heading(look: Look, version: string, drawn: boolean): string[] {
  const name = `${look.strong("graft")} ${look.quiet(version)}`;
  const about = look.quiet("The agent-native CMS");
  if (!look.on || !drawn) return [`  ${name}`, `  ${about}`];
  return [`  ${MARK[0]}`, `  ${MARK[1]}  ${name}`, `  ${MARK[2]}  ${about}`, `  ${MARK[3]}`];
}

interface HomeRow {
  readonly command: string;
  readonly arg?: string;
  readonly does: string;
}

export const HOME: readonly { title: string; rows: readonly HomeRow[] }[] = [
  {
    title: "Start",
    rows: [
      { command: "create", arg: "<dir>", does: "Make a new site" },
      { command: "init", does: "Add Graft to this folder" },
      { command: "doctor", does: "Check the setup and say what to do next" },
    ],
  },
  {
    title: "Write",
    rows: [
      { command: "dev", does: "Compile as you save, beside your dev server" },
      { command: "check", does: "Check every content file" },
      { command: "compile", does: "Check, then build the index" },
      { command: "studio", does: "Open the editor" },
    ],
  },
  {
    title: "Look",
    rows: [
      { command: "content", does: "List, read, search and write documents" },
      { command: "schema", does: "Show each collection and its fields" },
      { command: "explain", arg: "<code>", does: "What an error means and how to fix it" },
    ],
  },
  {
    title: "Connect",
    rows: [
      { command: "mcp", does: "Let an agent work on the project" },
      { command: "serve", does: "Run Graft over HTTP" },
      { command: "login", arg: "<url>", does: "Work on a hosted site" },
    ],
  },
];

export function home(look: Look, version: string, drawn = drawsBlocks(process.env)): string {
  const lines = ["", ...heading(look, version, drawn)];
  for (const { title, rows } of HOME) {
    lines.push("", `  ${look.strong(title)}`);
    for (const { command, arg, does } of rows) {
      const name = look.command(command) + (arg ? ` ${look.quiet(arg)}` : "");
      const width = command.length + (arg ? arg.length + 1 : 0);
      lines.push(`    ${name}${pad("", 18 - width)}${does}`);
    }
  }
  lines.push("", `  ${look.quiet("Every command:")} ${commandLine(look, "graft --help")}`, "");
  return lines.join("\n");
}
