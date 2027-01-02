/**
 * graft doctor — where this project's setup stands, as a checklist with the
 * one next step. MCP `setup_status` answers the same, so a coding agent and
 * the person it is helping read the same thing.
 */
import type { SetupStatus } from "@usegraft/compiler";
import { findConfig, loadConfig, loadProjectEnv } from "../config";
import { flow, pad, type Look } from "../look";
import { terminalSafe } from "../output";

/** The checklist for a person at a terminal, with the one next step apart from it. */
export function showDoctor(look: Look, status: SetupStatus): string {
  const width = Math.max(...status.checks.map((check) => check.title.length)) + 3;
  const sign = { pass: look.ok, warn: look.warn, fail: look.bad };
  const indent = " ".repeat(width + 4);
  const lines = status.checks.map((check) => {
    const detail = flow(
      look,
      terminalSafe(check.detail),
      indent,
      check.state === "pass" ? look.quiet : undefined,
    );
    return `  ${sign[check.state]} ${pad(check.title, width)}${detail.trimStart()}`;
  });
  const later = status.checks.some((check) => check.state === "warn");
  const next = status.next
    ? flow(look, terminalSafe(status.next), "        ").trimStart()
    : flow(
        look,
        later
          ? "Run `graft dev` for the site, or `graft studio` to edit. What is marked ! matters when you put the site online."
          : "Run `graft dev` to work on the site, or `graft studio` to edit.",
        "        ",
      ).trimStart();
  return ["", ...lines, "", `  ${look.strong("Next")}  ${next}`, ""].join("\n");
}

export async function doctorCommand(options: { cwd: string }): Promise<SetupStatus> {
  loadProjectEnv(options.cwd);
  const config = await loadConfig(findConfig(options.cwd));
  const { setupStatus } = await import("@usegraft/compiler/static");
  const url = process.env.DATABASE_URL;
  const postgres = config.index.driver === "postgres";
  const handle = postgres && url ? (await import("@usegraft/db")).createDb(url) : undefined;
  try {
    return await setupStatus({
      projectDir: config.projectDir,
      contentDir: config.contentDir,
      index: config.index.driver,
      source: config.content.source,
      ...(config.index.driver === "static" ? { staticIndexPath: config.index.path } : {}),
      ...(handle ? { db: handle.db } : {}),
      ...(url ? { databaseUrl: url } : {}),
    });
  } finally {
    await handle?.close();
  }
}
