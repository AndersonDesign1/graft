/**
 * CLI-facing rendering of compile results. Errors are printed by output.ts.
 */
import type { CompileResult } from "@usegraft/core/compiler";
import type { ChangeSet } from "@usegraft/core/contracts";
import { count, took, type Look } from "./look";
import { terminalSafe } from "./output";

export function formatCompileResult(result: CompileResult): string {
  const { added, changed, removed, unchanged } = result.changes;
  const lines = [
    `Compiled ${result.count} doc(s) @ ${result.gitSha?.slice(0, 7) ?? "no-git"}: ` +
      `+${added.length} added, ~${changed.length} changed, -${removed.length} removed, ${unchanged} unchanged`,
  ];
  for (const key of [...added, ...changed]) lines.push(`  upserted ${key}`);
  for (const key of removed) lines.push(`  removed  ${key}`);
  return lines.join("\n");
}

/** More changed documents than this are counted, not listed: a first compile changes them all. */
const LISTED = 20;

/** The documents a compile changed, each with a sign for what happened to it. */
export function changeLines(look: Look, changes: ChangeSet): string[] {
  const lines: string[] = [];
  const list = (sign: string, keys: readonly string[]): void => {
    for (const key of keys.slice(0, LISTED - lines.length)) {
      lines.push(`${sign} ${look.path(terminalSafe(key).replace(/\s+/g, " "))}`);
    }
  };
  list(look.added("+"), changes.added);
  list(look.changed("~"), changes.changed);
  list(look.removed("-"), changes.removed);
  const more =
    changes.added.length + changes.changed.length + changes.removed.length - lines.length;
  return more > 0 ? [...lines, look.quiet(`and ${more} more`)] : lines;
}

/** `58 documents ready in 84 ms`, which is what a compile comes to. */
export function readyLine(look: Look, result: CompileResult, ms: number): string {
  return `${look.ok} ${look.strong(`${count(result.count, "document")} ready`)} ${look.quiet(`in ${took(ms)}`)}`;
}

/** A compile for a person at a terminal: what changed, then that it worked. */
export function showCompile(look: Look, result: CompileResult, ms: number): string {
  const { added, changed, removed, unchanged } = result.changes;
  const counts = [
    [added.length, "added"],
    [changed.length, "changed"],
    [removed.length, "removed"],
  ] as const;
  const moved = counts.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
  const summary =
    moved.length === 0 ? "Nothing changed" : [...moved, `${unchanged} unchanged`].join(", ");
  const listed = changeLines(look, result.changes).map((line) => `  ${line}`);
  return [
    "",
    ...(listed.length > 0 ? [...listed, ""] : []),
    `  ${readyLine(look, result, ms)}`,
    `  ${look.quiet(summary)}`,
    "",
  ].join("\n");
}

/** What `graft compile --json` prints: the payload a revalidate route reads. */
export interface CompileJson {
  branch: string;
  gitSha: string | null;
  changes: ChangeSet;
}

export function compileJson(branch: string, result: CompileResult): CompileJson {
  const { added, changed, removed, unchanged } = result.changes;
  return { branch, gitSha: result.gitSha, changes: { added, changed, removed, unchanged } };
}
