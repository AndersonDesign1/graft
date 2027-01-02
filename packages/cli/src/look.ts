/**
 * How the CLI looks at a terminal: one color for each kind of word, the same
 * in every command and in the docs. `graft` is blue, a command green, a flag
 * cyan, a document or a file magenta. Quiet text is dim, and red is what failed
 * or was removed.
 *
 * All of it is for a person at a terminal. With color off (a pipe, a file,
 * CI, an agent, NO_COLOR) every command prints the plain text it always has,
 * so scripts that read it keep working.
 */
import { COMMANDS } from "./registry";
import { useColor } from "./term";

type Paint = (text: string) => string;

export interface Look {
  /** False when the output is plain: print the text scripts read. */
  readonly on: boolean;
  /** The `graft` in a command line. */
  readonly bin: Paint;
  readonly command: Paint;
  readonly flag: Paint;
  /** A document id, a file or a folder. */
  readonly path: Paint;
  readonly link: Paint;
  /** The line to read first. */
  readonly strong: Paint;
  /** What supports it: counts, times, hints. */
  readonly quiet: Paint;
  readonly added: Paint;
  readonly changed: Paint;
  readonly removed: Paint;
  /** The signs a result opens with. */
  readonly ok: string;
  readonly warn: string;
  readonly bad: string;
  /** Graft's mark, in two characters. */
  readonly mark: string;
}

function makeLook(on: boolean): Look {
  const paint =
    (codes: string): Paint =>
    (text) =>
      on && text !== "" ? `\u001b[${codes}m${text}\u001b[0m` : text;
  const added = paint("32");
  return {
    on,
    bin: paint("1;34"),
    command: added,
    flag: paint("36"),
    path: paint("35"),
    link: paint("36"),
    strong: paint("1"),
    quiet: paint("2"),
    added,
    changed: paint("33"),
    removed: paint("31"),
    ok: paint("1;32")("✓"),
    warn: paint("1;33")("!"),
    bad: paint("1;31")("✗"),
    mark: paint("1;34")("▛▟"),
  };
}

export const PLAIN = makeLook(false);
export const COLOR = makeLook(true);

let plain = 0;

/** Run `fn` with every look plain: what --json leaves on stderr is for a log. */
export async function withPlainLook<T>(fn: () => Promise<T>): Promise<T> {
  plain += 1;
  try {
    return await fn();
  } finally {
    plain -= 1;
  }
}

/** The look for what goes to this stream: color for a person, plain for anything else. */
export function lookFor(stream: { isTTY?: boolean }, env: NodeJS.ProcessEnv = process.env): Look {
  return plain === 0 && useColor(env, stream.isTTY) ? COLOR : PLAIN;
}

/** How many of `words` name a command: 2 for `content get posts/launch`. */
function commandLength(words: readonly string[]): number {
  for (let length = Math.min(words.length, 2); length > 0; length--) {
    const named = COMMANDS.some((spec) =>
      words.slice(0, length).every((word, at) => spec.path[at] === word),
    );
    if (named) return length;
  }
  return 0;
}

/** A command line with each part in its color. */
export function commandLine(look: Look, line: string): string {
  if (!look.on) return line;
  const words = line.split(" ");
  const start = words.indexOf("graft");
  if (start === -1) return look.strong(line);
  const named = start + commandLength(words.slice(start + 1));
  return words
    .map((word, at) => {
      if (at === start) return look.bin(word);
      if (at < start) return word;
      if (at <= named) return look.command(word);
      if (/^\[?--?[a-z]/i.test(word)) return look.flag(word);
      return /^[<[]/.test(word) ? look.quiet(word) : word;
    })
    .join(" ");
}

/** A sentence with its `commands` in color instead of backticks. */
export function prose(look: Look, text: string): string {
  return look.on
    ? text.replace(/`([^`\n]+)`/g, (_ticks, code: string) => commandLine(look, code))
    : text;
}

/** Wide enough to read, narrow enough not to. */
const MAX_WIDTH = 88;

/**
 * A paragraph broken at the terminal's width, each line indented. A command
 * in backticks is never broken, so it can be copied whole.
 */
export function flow(
  look: Look,
  text: string,
  indent: string,
  paint: Paint = (line) => line,
): string {
  const width = Math.min(process.stdout.columns || MAX_WIDTH, MAX_WIDTH) - indent.length;
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.match(/(?:`[^`]*`|[^\s`]|`)+/g) ?? []) {
      const next = line === "" ? word : `${line} ${word}`;
      if (line !== "" && next.replaceAll("`", "").length > width) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines
    .map((line) => (line === "" ? "" : `${indent}${paintAround(look, line, paint)}`))
    .join("\n");
}

/** Paint the words of a line, and its commands in their own colors. */
function paintAround(look: Look, line: string, paint: Paint): string {
  return line
    .split(/(`[^`]+`)/)
    .map((part) =>
      part.startsWith("`") && part.endsWith("`") && part.length > 2
        ? commandLine(look, part.slice(1, -1))
        : paint(part),
    )
    .join("");
}

/** Pad by what shows, not by what the color codes add. */
export function pad(text: string, width: number, paint: Paint = (plain) => plain): string {
  return paint(text) + " ".repeat(Math.max(0, width - text.length));
}

/** Lines at a terminal stand off its edge, with an empty line before and after. */
export function frame(look: Look, lines: readonly string[]): string {
  const text = lines.join("\n");
  return look.on ? `\n${text.replace(/^(?=.)/gm, "  ")}\n` : text;
}

/** `1 document`, `2 documents`. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** How long something took, the way a person says it. */
export function took(ms: number): string {
  return ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`;
}
