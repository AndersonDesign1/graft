/**
 * Help text, rendered from the registry. The root help lists commands by what
 * you would use them for; a command's help is its usage, what it does, its
 * flags and examples.
 */
import {
  COMMANDS,
  GROUPS,
  HELP_FLAG,
  commandId,
  commandsUnder,
  flagsOf,
  usageOf,
  type ArgSpec,
  type CommandSpec,
  type DatabaseNeed,
  type ExitCodeSpec,
  type FlagSpec,
  type Group,
} from "./registry";
import { PLAIN, commandLine, flow, frame, pad, prose, type Look } from "./look";
import { ENVIRONMENT, EXIT_CODES, TOPICS, type EnvVarSpec, type TopicSpec } from "./topics";

const COLUMN = 22;

function row(look: Look, left: string, right: string, paint: (text: string) => string): string {
  const under = " ".repeat(COLUMN);
  // Plain help keeps each entry on one line, for whoever searches it.
  const text = look.on ? flow(look, right, `${under}  `).trimStart() : right;
  return left.length >= COLUMN - 2
    ? `  ${paint(left)}\n${under}${text}`
    : `  ${pad(left, COLUMN - 2, paint)}${text}`;
}

/** `-b, --branch <id>`, with the value quieter than the flag. */
const paintFlag =
  (look: Look) =>
  (text: string): string =>
    text.replace(/^(-.*?)( [^-\s].*)?$/, (_all, names: string, value: string | undefined) =>
      [look.flag(names), look.quiet(value ?? "")].join(""),
    );

export function rootHelp(look: Look = PLAIN): string {
  const title = (text: string): string => (look.on ? look.strong(text) : `${text}:`);
  const lines = look.on
    ? [
        `${look.mark} ${look.strong("graft")}`,
        look.quiet("The agent-native CMS"),
        "",
        commandLine(look, "graft <command> [options]"),
      ]
    : ["graft — the agent-native CMS", "", "Usage: graft <command> [options]"];
  for (const [group, name] of Object.entries(GROUPS)) {
    lines.push("", title(name));
    for (const spec of COMMANDS.filter((candidate) => candidate.group === group)) {
      lines.push(row(look, commandId(spec), spec.summary, look.command));
    }
  }
  lines.push(
    "",
    title("Options"),
    row(look, "-h, --help", "Show help; `graft <command> --help` for one command", paintFlag(look)),
    row(look, "-v, --version", "Show the version", paintFlag(look)),
    "",
    "Help topics: " +
      TOPICS.map((topic) => topic.name).join(", ") +
      ` (${commandLine(look, "graft help <topic>")})`,
    `Scripts and agents: add ${look.flag("--json")} to a command that prints data; see ${commandLine(look, "graft help json")}.`,
  );
  return frame(look, lines);
}

function flagLine(look: Look, flag: FlagSpec): string {
  const names = `${flag.short ? `-${flag.short}, ` : ""}--${flag.name}`;
  const value = flag.type === "boolean" ? "" : ` ${flag.value ?? "<value>"}`;
  const env = flag.env ? ` (or ${flag.env})` : "";
  const many = flag.multiple ? " Repeat it for more." : "";
  return row(look, `${names}${value}`, `${flag.summary}${env}.${many}`, paintFlag(look));
}

const WIDTH = 92;

/** A usage line too wide for a terminal, broken before a flag. */
function wrapUsage(usage: string): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of usage.split(/ (?=\[--)/)) {
    if (line && line.length + word.length + 1 > WIDTH) {
      lines.push(line);
      line = `    ${word}`;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

/** Help for one command, or for every command under a family like `graft db`. */
export function commandHelp(words: readonly string[], look: Look = PLAIN): string | undefined {
  const exact = COMMANDS.find(
    (spec) => spec.path.length === words.length && spec.path.every((w, i) => w === words[i]),
  );
  // `graft branch create --help` is about create alone; `graft branch --help`
  // is about the whole family, the list included.
  const specs = exact && exact.path.length > 1 ? [exact] : commandsUnder(words);
  if (specs.length === 0) return undefined;

  const usages = specs.flatMap((spec) => wrapUsage(usageOf(spec)));
  const title = (text: string): string => (look.on ? look.strong(text) : `${text}:`);
  const lines = look.on
    ? usages.map((usage) => paintUsage(look, usage))
    : [`Usage: ${usages[0]}`, ...usages.slice(1).map((usage) => `       ${usage}`)];
  for (const spec of specs) {
    lines.push("");
    if (specs.length > 1) {
      lines.push(`${commandLine(look, `graft ${commandId(spec)}`)}: ${spec.summary}.`);
    }
    if (spec.description) lines.push(...spec.description.map((line) => prose(look, line)));
    else if (specs.length === 1) lines.push(`${spec.summary}.`);
  }

  // Each command's own flags first, then the ones every command of its kind
  // takes (--json, --no-input, --help).
  const own = specs.flatMap((spec) => spec.flags);
  const shared = specs.flatMap((spec) => flagsOf(spec)).filter((flag) => !own.includes(flag));
  const flags: FlagSpec[] = [];
  for (const flag of [...own, ...shared.filter((flag) => flag !== HELP_FLAG), HELP_FLAG]) {
    if (!flags.some((seen) => seen.name === flag.name)) flags.push(flag);
  }
  lines.push("", title("Options"), ...flags.map((flag) => flagLine(look, flag)));

  const exits = specs.flatMap((spec) => spec.exitCodes ?? []);
  if (exits.length > 0) {
    lines.push(
      "",
      title("Exit codes"),
      ...exits.map((exit) => `  ${look.strong(String(exit.code))}  ${prose(look, exit.meaning)}`),
    );
  }
  const examples = specs.flatMap((spec) => spec.examples ?? []);
  if (examples.length > 0) {
    lines.push(
      "",
      title("Examples"),
      ...examples.map((example) => `  ${commandLine(look, example)}`),
    );
  }
  return frame(look, lines);
}

/** A usage line, or one broken off it, which starts with a flag. */
function paintUsage(look: Look, usage: string): string {
  const line = usage.trimStart();
  const indent = usage.slice(0, usage.length - line.length);
  const painted = line.startsWith("graft")
    ? commandLine(look, line)
    : line
        .split(" ")
        .map((word) => (/^\[?-/.test(word) ? look.flag(word) : look.quiet(word)))
        .join(" ");
  return indent + painted;
}

export function topicHelp(name: string, look: Look = PLAIN): string | undefined {
  const topic: TopicSpec | undefined = TOPICS.find((candidate) => candidate.name === name);
  return (
    topic &&
    frame(look, [
      look.strong(`${topic.summary}.`),
      "",
      ...topic.body.map((line) => prose(look, line)),
    ])
  );
}

/** `graft commands`: one line per command. */
export function commandList(look: Look = PLAIN): string {
  return COMMANDS.map((spec) => row(look, commandId(spec), spec.summary, look.command)).join("\n");
}

/** One command, as `graft commands --json` describes it. */
export interface CommandDescription {
  id: string;
  path: readonly string[];
  usage: string;
  summary: string;
  description: string | null;
  group: Group;
  args: readonly ArgSpec[];
  flags: FlagSpec[];
  json: boolean;
  database: DatabaseNeed;
  interactive: boolean;
  longRunning: boolean;
  exitCodes: readonly ExitCodeSpec[];
  examples: readonly string[];
}

export interface CliDescription {
  version: string;
  groups: typeof GROUPS;
  commands: CommandDescription[];
  exitCodes: readonly ExitCodeSpec[];
  environment: readonly EnvVarSpec[];
  topics: { name: string; summary: string }[];
}

/** `graft commands --json`: everything the help shows, as data. */
export function describeCli(version: string): CliDescription {
  return {
    version,
    groups: GROUPS,
    commands: COMMANDS.map((spec: CommandSpec) => ({
      id: commandId(spec),
      path: spec.path,
      usage: usageOf(spec),
      summary: spec.summary,
      description: spec.description?.join(" ") ?? null,
      group: spec.group,
      args: spec.args ?? [],
      flags: flagsOf(spec),
      json: spec.json === true,
      database: spec.database,
      interactive: spec.interactive === true,
      longRunning: spec.longRunning === true,
      exitCodes: spec.exitCodes ?? [],
      examples: spec.examples ?? [],
    })),
    exitCodes: EXIT_CODES,
    environment: ENVIRONMENT,
    topics: TOPICS.map((topic) => ({ name: topic.name, summary: topic.summary })),
  };
}
