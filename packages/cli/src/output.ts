/**
 * How a command's answer and its failures reach the terminal.
 *
 * The rule: with --json, stdout carries one JSON object and nothing else, and
 * a failure is one JSON line on stderr. Without it, people get text. Either
 * way the exit code says what kind of outcome it was (topics.ts EXIT_CODES).
 */
import { commandLine, flow, lookFor, prose, withPlainLook, type Look } from "./look";
import { EXIT_FOR_ERROR } from "./topics";

/** An error that crossed into the CLI with a code and a fix: GraftError or UsageError. */
export interface ReportableError {
  code: string;
  message: string;
  fix?: string;
  details?: Record<string, unknown>;
}

/** Indented for a person at a terminal, one line for a pipe or a file. */
export function formatJson(value: unknown, pretty = Boolean(process.stdout.isTTY)): string {
  return pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
}

const REPLACEMENT = "\uFFFD";

/**
 * Text from a site, a publisher or a document, made safe to print. Control
 * characters can carry escape sequences that rewrite earlier lines, retitle
 * the window or reach the clipboard. A newline and a tab stay; a CRLF pair
 * becomes a newline; every other C0 control, DEL and C1 control (which
 * includes the one-byte CSI) becomes a visible placeholder.
 */
export function terminalSafe(text: string): string {
  let out = "";
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code === 13 && text.charCodeAt(at + 1) === 10) continue;
    const control = code < 32 || (code >= 127 && code <= 159);
    out += control && code !== 10 && code !== 9 ? REPLACEMENT : text.charAt(at);
  }
  return out;
}

const TOKEN = /graft_at_[A-Za-z0-9_-]+/g;

/** Hide every Studio agent token in text about to be printed. */
export function redact(text: string): string {
  return text.replace(TOKEN, (token) => `${token.slice(0, 13)}…`);
}

export function exitCodeFor(code: string): number {
  return EXIT_FOR_ERROR.get(code) ?? 1;
}

/** A line for a person: its `commands` in color at a terminal, as written anywhere else. */
export function say(line: string): void {
  console.log(prose(lookFor(process.stdout), terminalSafe(redact(line))));
}

/**
 * An error as a person reads it: what happened, what to do, then the code to
 * look up. The details are for programs, which read them with --json.
 */
export function formatError(look: Look, error: ReportableError): string {
  const safe = (text: string): string => terminalSafe(redact(text));
  // Usage errors start in lower case, to follow "graft: ".
  const message = error.message.replace(/^(?!graft\b)[a-z](?=[a-z]* )/, (letter) =>
    letter.toUpperCase(),
  );
  // An approval is a step for a person to take, not something that broke.
  const sign = exitCodeFor(error.code) === 3 ? look.warn : look.bad;
  const lines = ["", `  ${sign} ${flow(look, safe(message), "    ", look.strong).trimStart()}`];
  if (error.fix) lines.push(flow(look, safe(error.fix), "    "));
  if (error.code !== "USAGE_INVALID") {
    const more =
      error.code === "INTERNAL_ERROR"
        ? look.quiet(error.code)
        : commandLine(look, `graft explain ${error.code}`);
    lines.push("", `    ${more}`);
  }
  return [...lines, ""].join("\n");
}

/** Print an error the way the caller asked for output, and return the exit code. */
export function reportError(error: ReportableError, json: boolean): number {
  if (json) {
    // JSON.stringify leaves out a missing fix or details: GraftErrorJSON's shape.
    const line = {
      error: error.code,
      message: error.message,
      fix: error.fix,
      details: error.details,
    };
    console.error(terminalSafe(redact(JSON.stringify(line))));
  } else if (lookFor(process.stderr).on) {
    console.error(formatError(lookFor(process.stderr), error));
  } else if (error.code === "USAGE_INVALID") {
    console.error(terminalSafe(redact(`graft: ${error.message}`)));
    if (error.fix) console.error(terminalSafe(redact(error.fix)));
  } else {
    console.error(terminalSafe(redact(`error ${error.code}: ${error.message}`)));
    if (error.fix) console.error(terminalSafe(redact(`  fix: ${error.fix}`)));
    if (error.details) {
      console.error(terminalSafe(redact(`  details: ${JSON.stringify(error.details)}`)));
    }
  }
  return exitCodeFor(error.code);
}

/**
 * Run `fn` with stdout held for the JSON alone. Anything can write there
 * mid-command: postgres-js prints server notices with console.log, and a
 * config or helper may call console.info, console.debug or
 * process.stdout.write. So the stream itself points at stderr while it runs,
 * and the console methods that print to stdout are swapped too, for a console
 * that does not write through the stream (a test runner's, or one an app
 * replaced).
 */
export async function withStdoutReserved<T>(fn: () => Promise<T>): Promise<T> {
  const { log, info, debug } = console;
  const write = process.stdout.write;
  console.log = console.info = console.debug = console.error;
  process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
  try {
    return await withPlainLook(fn);
  } finally {
    process.stdout.write = write;
    Object.assign(console, { log, info, debug });
  }
}
