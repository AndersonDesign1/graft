/**
 * graft check — every check a publish or compile makes, on the files alone,
 * with no database: the schema, slug uniqueness, MDX safety, and references
 * that point at nothing. What a content-only CI job runs in seconds.
 */
import { existsSync } from "node:fs";
import { relative } from "node:path";
import type { ReadDocsOptions } from "@usegraft/core/compiler/static";
import { GraftError } from "@usegraft/core/contracts";
import { findConfig, loadConfig } from "../config";
import { count, flow, took, type Look } from "../look";
import { terminalSafe } from "../output";

/** One problem with one file, shaped like the GraftError a compile would throw. */
export interface CheckProblem {
  code: string;
  message: string;
  fix?: string;
  details?: Record<string, unknown>;
}

export interface CheckResult {
  documents: number;
  problems: CheckProblem[];
}

export function formatProblem(problem: CheckProblem): string {
  return problem.fix
    ? `${problem.code}: ${problem.message}\n  ${problem.fix}`
    : `${problem.code}: ${problem.message}`;
}

/**
 * What a check found, for a person at a terminal: each file, what is wrong
 * with it and what to do, then how many there are.
 */
export function showCheck(look: Look, result: CheckResult, ms: number): string {
  const { documents, problems } = result;
  if (problems.length === 0) {
    const checked = `${count(documents, "document")} checked, no problems`;
    return `\n  ${look.ok} ${look.strong(checked)} ${look.quiet(`in ${took(ms)}`)}\n`;
  }
  const lines: string[] = [""];
  for (const { message: raw, fix, details } of problems) {
    // A file name or a field can hold anything, escape sequences included.
    const message = terminalSafe(raw);
    const [file = "", ...rest] = message.split(" ");
    const field = /^field "([^"]+)" (.+)$/s.exec(rest.join(" "));
    // A problem in one place reads as that place, then what is wrong there.
    if (field && typeof details?.sourcePath === "string") {
      lines.push(`  ${look.bad} ${look.path(file)}`);
      lines.push(flow(look, `${field[1]} ${field[2]}`, "    "));
    } else lines.push(`  ${look.bad} ${flow(look, message, "    ", look.strong).trimStart()}`);
    if (fix) lines.push(flow(look, terminalSafe(fix), "    ", look.quiet));
    lines.push("");
  }
  const of = documents > 0 ? ` ${look.quiet(`in ${count(documents, "document")}`)}` : "";
  lines.push(`  ${look.strong(count(problems.length, "problem"))}${of}`, "");
  return lines.join("\n");
}

export async function checkCommand(options: { cwd: string }): Promise<CheckResult> {
  const config = await loadConfig(findConfig(options.cwd));
  if (!existsSync(config.contentDir)) {
    // A database-sourced checkout that was never pulled has nothing to check.
    return { documents: 0, problems: [] };
  }
  const [{ findBrokenReferences, readSourceFiles, validateTree }, { openMdxCache }] =
    await Promise.all([import("@usegraft/core/compiler/static"), import("../mdx-cache")]);
  const mdxScanCache = openMdxCache(config.contentDir);
  // References are left to findBrokenReferences below, which lists every one.
  const checks: ReadDocsOptions = { mdxTrust: config.mdxTrust };
  if (mdxScanCache) checks.mdxScanCache = mdxScanCache;
  let docs;
  try {
    docs = await validateTree(readSourceFiles(config.contentDir), config.collections, checks);
  } catch (error) {
    if (!(error instanceof GraftError)) throw error;
    // readDocs stops at the first kind of problem; report it like the rest.
    const problem: CheckProblem = { code: error.code, message: error.message };
    if (error.fix) problem.fix = error.fix;
    if (error.details) problem.details = error.details;
    return { documents: 0, problems: [problem] };
  } finally {
    mdxScanCache?.save();
  }
  const where = relative(options.cwd, config.contentDir) || ".";
  const problems = findBrokenReferences(docs, config.collections).map(
    (ref): CheckProblem => ({
      code: "CONTENT_REFERENCE_NOT_FOUND",
      message: `${where}/${ref.sourcePath} field "${ref.field}" points at ${ref.to}/${ref.slug}, which doesn't exist.`,
      fix: `Create ${ref.to}/${ref.slug}, or change the field to a document that exists.`,
      details: { sourcePath: ref.sourcePath, field: ref.field, collection: ref.to, slug: ref.slug },
    }),
  );
  return { documents: docs.length, problems };
}
