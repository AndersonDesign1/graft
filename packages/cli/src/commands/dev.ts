/**
 * graft dev — watch the content tree + graft.config and recompile on change.
 *
 * Failures never stop the watcher: a validation error prints its `fix` and the
 * next save retries — the edit → compile → render loop an agent or human sits in.
 *
 * `graft dev -- next dev` also runs the site's own dev server, after the first
 * compile so the index exists when it starts. One terminal, one Ctrl+C: when
 * either stops, both do. `--studio` serves Studio from this process too, so
 * `npm run dev` in a new site starts everything a first edit needs.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { basename, relative } from "node:path";
import type { CompileResult } from "@usegraft/core/compiler";
import { GraftError } from "@usegraft/core/contracts";
import {
  CONFIG_FILENAMES,
  findConfig,
  loadConfig,
  loadProjectEnv,
  requireDatabaseUrl,
  type ProjectConfig,
} from "../config";
import { lookFor, pad, took, type Look } from "../look";
import { reportError, terminalSafe } from "../output";
import { changeLines, formatCompileResult, readyLine } from "../report";
import { assertNoStaticBranch } from "./compile";
import type { RunningStudio } from "./studio";

const DEBOUNCE_MS = 150;
/** Files in the project directory whose edit reloads the config. */
const CONFIG_INPUTS: readonly string[] = [...CONFIG_FILENAMES, "graft.collections.ts"];

export interface DevCommandOptions {
  cwd: string;
  branchId?: string;
  /** A dev server to run alongside, such as ["next", "dev"]: what follows `--`. */
  command?: readonly string[];
  /** Serve Studio too, on GRAFT_STUDIO_PORT or 4983, from the first compile that succeeds. */
  studio?: boolean;
  /** Overridable for tests: where Studio listens. */
  studioPort?: number;
}

/** `  14:02:11  ~ docs/cli  9 ms`: one save, for a person at a terminal. */
export function showSave(look: Look, result: CompileResult, ms: number, at: Date): string {
  const time = at.toTimeString().slice(0, 8);
  const [first = look.quiet("no changes"), ...rest] = changeLines(look, result.changes);
  return [
    `  ${look.quiet(time)}  ${first}  ${look.quiet(took(ms))}`,
    ...rest.map((line) => `  ${" ".repeat(time.length)}  ${line}`),
  ].join("\n");
}

/**
 * Resolves when the watcher is stopped (SIGINT/SIGTERM), or when the command
 * it runs exits, with the exit code `graft dev` should end with.
 */
export async function devCommand(options: DevCommandOptions): Promise<number> {
  loadProjectEnv(options.cwd);
  // After .env, which can hold NO_COLOR.
  const look = lookFor(process.stdout);
  /** `  Studio     http://…`: what is running, lined up under the title. */
  const about = (name: string, value: string): string => `  ${pad(name, 11, look.quiet)}${value}`;
  /** Something that happened along the way, quieter than the result of a save. */
  const note = (line: string): void => console.log(look.on ? `  ${look.quiet(line)}` : line);
  const configPath = findConfig(options.cwd);
  let config: ProjectConfig = await loadConfig(configPath);

  if (!existsSync(config.contentDir)) {
    throw new GraftError({
      code: "CONTENT_DIR_NOT_FOUND",
      message: `Content directory ${config.contentDir} does not exist.`,
      fix: "Create it (documents live at <contentDir>/<collection>/<slug>.mdx) or fix the `contentDir` export in graft.config.ts, then restart `graft dev`.",
    });
  }

  // Static mode: no env, no connections — the compile target is the artifact.
  const isStatic = config.index.driver === "static";
  if (isStatic) assertNoStaticBranch(options.branchId);

  const url = isStatic ? undefined : requireDatabaseUrl();
  // Heavy imports only after the project checks out, and the database driver
  // only for a project that has a database.
  const [{ compileStatic }, { openMdxCache }, postgres] = await Promise.all([
    import("@usegraft/core/compiler/static"),
    import("../mdx-cache"),
    url === undefined
      ? undefined
      : Promise.all([import("@usegraft/core/compiler"), import("@usegraft/core/db")]),
  ]);
  const [compiler, db] = postgres ?? [];
  // Resolved once at startup: a neon branch gets its own connection; overlay
  // (registered or not) shares the control one. Static mode opens nothing.
  const control = url !== undefined ? db?.createDb(url) : undefined;
  const branch =
    control !== undefined && url !== undefined
      ? await db?.resolveBranchHandle(control.db, options.branchId ?? "main", { databaseUrl: url })
      : undefined;
  const writeBranch =
    branch !== undefined && db !== undefined ? db.scopeWriteBranch(branch.scope) : "main";
  let timer: NodeJS.Timeout | undefined;
  /** Set once the watchers exist; recompiles are scheduled before that. */
  let rewatchContent: (() => void) | undefined;
  let compiling = false;
  let dirty = false;
  let configDirty = false;
  /** Whether a compile has succeeded: the dev server waits for one, so it never starts without an index. */
  let compiled = false;
  /** Whether one has failed: the next that succeeds is a save, not the start. */
  let failed = false;
  /** Starts the dev server once a compile has succeeded; set once the stop logic below exists. */
  let startServerIfReady: (() => void) | undefined;
  /** Restarts Studio on the config the last compile used; set once Studio can run. */
  let restartStudio: (() => void) | undefined;
  /**
   * A config was loaded that Studio, which reads it when it starts, may not
   * have. Kept until a compile succeeds: when the new config needs a content
   * fix first, the compile that succeeds is a later one.
   */
  let studioBehind = false;

  const compileOnce = async (): Promise<CompileResult> => {
    // A save changes one document. The rest keep the scan they already have.
    const mdxScanCache = openMdxCache(config.contentDir);
    const tree = {
      contentDir: config.contentDir,
      collections: config.collections,
      mdxTrust: config.mdxTrust,
      mdxScanCache,
    };
    try {
      if (branch !== undefined && compiler !== undefined) {
        return await compiler.compile({
          ...tree,
          db: branch.db,
          branchId: writeBranch,
          source: config.content.source,
        });
      }
      return await compileStatic({
        ...tree,
        indexPath: (config.index as { driver: "static"; path: string }).path,
      });
    } finally {
      mdxScanCache?.save();
    }
  };

  const runCompile = async (): Promise<void> => {
    if (compiling) {
      dirty = true;
      return;
    }
    compiling = true;
    try {
      if (configDirty) {
        configDirty = false;
        studioBehind = true;
        const previous = config;
        config = await loadConfig(configPath);
        note(`reloaded ${basename(configPath)}`);
        // Watchers were created once at startup against the ORIGINAL
        // contentDir, so a config edit that relocated it left compile reading
        // one directory while the watcher polled another: every later save was
        // invisible and `graft dev` silently stopped recompiling.
        // Switching the content source starts or stops the file watcher the
        // same way.
        if (
          config.contentDir !== previous.contentDir ||
          config.content.source !== previous.content.source
        ) {
          rewatchContent?.();
        }
      }
      const started = performance.now();
      const result = await compileOnce();
      const ms = performance.now() - started;
      if (!look.on) console.log(formatCompileResult(result));
      else if (compiled) console.log(showSave(look, result, ms, new Date()));
      // The first one says the site is ready; what it built is not news. Its
      // time is the whole wait, from the process starting.
      else console.log(`  ${readyLine(look, result, failed ? ms : performance.now())}`);
      compiled = true;
      // After the compile succeeds, so Studio never runs a config the index refused.
      if (studioBehind) {
        studioBehind = false;
        restartStudio?.();
      }
      startServerIfReady?.();
    } catch (error) {
      // Keep watching: the next save is the retry.
      failed = true;
      if (error instanceof GraftError) reportError(error, false);
      else console.error(error);
    } finally {
      compiling = false;
      if (dirty) {
        dirty = false;
        schedule();
      }
    }
  };

  const schedule = (configChanged = false): void => {
    if (configChanged) configDirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => void runCompile(), DEBOUNCE_MS);
  };

  if (look.on) console.log(`\n  ${look.mark} ${look.strong("graft dev")}\n`);
  await runCompile();

  // In a database-sourced project the files are a checkout: an edit to one
  // changes nothing until it is pushed, so watching them would only mislead.
  const watchContent = (): FSWatcher | undefined =>
    config.content.source === "database"
      ? undefined
      : watch(config.contentDir, { recursive: true }, () => schedule());
  const fromDatabase = config.content.source === "database";
  let contentWatcher = watchContent();
  const watchers: FSWatcher[] = [
    // graft.collections.ts is imported by the config, so an edit to it is a
    // config change too.
    watch(config.projectDir, (_event, filename) => {
      if (filename && CONFIG_INPUTS.includes(filename)) schedule(true);
    }),
  ];

  rewatchContent = (): void => {
    contentWatcher?.close();
    contentWatcher = watchContent();
    note(
      contentWatcher
        ? `now watching ${relative(options.cwd, config.contentDir) || "."}`
        : "content is in the database: edit it in Studio",
    );
  };

  const watchedContent = relative(options.cwd, config.contentDir) || ".";
  const branchLabel =
    branch === undefined
      ? "static index"
      : branch.scope.kind === "physical"
        ? `${branch.name} (neon)`
        : (options.branchId ?? "main");
  // Publishes already update the index; what a developer needs to hear is
  // that their files are now behind. Polled, not LISTENed: a pooled
  // connection (most hosted Postgres) drops LISTEN between transactions.
  let announcer: NodeJS.Timeout | undefined;
  if (fromDatabase && branch !== undefined) {
    const { publishedSince } = await import("@usegraft/core/db");
    let since = new Date();
    let seen = new Set<string>();
    announcer = setInterval(() => {
      void publishedSince(branch.db, writeBranch, since)
        .then((changes) => {
          const fresh = changes.filter((change) => !seen.has(change.id));
          const last = changes.at(-1);
          if (last) {
            since = last.publishedAt;
            // Only revisions at the newest timestamp can come back next time.
            seen = new Set(
              changes.filter((c) => c.publishedAt.getTime() === since.getTime()).map((c) => c.id),
            );
          }
          for (const line of announce(fresh)) note(line);
        })
        .catch(() => {
          // A dropped connection is retried on the next tick.
        });
    }, ANNOUNCE_MS);
  }
  const command = options.command?.length ? options.command : undefined;
  if (look.on) {
    const watched = fromDatabase ? [] : [watchedContent];
    console.log("");
    if (fromDatabase) console.log(about("Content", "in the database: edit it in Studio"));
    if (branch !== undefined) console.log(about("Branch", branchLabel));
    console.log(about("Watching", [...watched, basename(configPath)].join(", ")));
    if (command) console.log(about("Running", command.join(" ")));
    if (!options.studio) console.log("");
  } else
    console.log(
      fromDatabase
        ? `Content is in the database (branch: ${branchLabel}): edit it in Studio. Watching ${basename(configPath)}. Ctrl+C to stop.`
        : `Watching ${watchedContent} + ${basename(configPath)} (branch: ${branchLabel}). Ctrl+C to stop.`,
    );

  if (command && !compiled) {
    note(
      `Fix the error above and save: ${command.join(" ")} starts after the first compile that succeeds.`,
    );
  }
  let server: ChildProcess | undefined;
  let studio: RunningStudio | undefined;
  /** Set once Studio has been asked to start, so it starts once. */
  let studioStarted = false;
  /** The config changed while Studio was coming up: restart it once it is. */
  let studioStale = false;
  const exitCode = await new Promise<number>((resolveStopped) => {
    const stop = (code: number): void => {
      // First, so a Studio still starting closes itself when it is up.
      stopping = true;
      clearTimeout(timer);
      clearInterval(announcer);
      contentWatcher?.close();
      for (const watcher of watchers) watcher.close();
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      resolveStopped(code);
    };
    /** Set when graft dev itself was asked to stop: the server's exit is then expected. */
    let stopping = false;
    const onSignal = (signal: NodeJS.Signals): void => {
      // First, so a compile still running cannot start the server after this.
      stopping = true;
      if (!server || server.exitCode !== null || server.signalCode !== null) return stop(0);
      // The terminal sends Ctrl+C to the server too; a SIGTERM may reach only
      // graft dev. Either way, stop once the server has.
      stopServer(server, signal);
    };
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
    startServerIfReady = (): void => {
      if (!compiled || stopping) return;
      // Studio first, so its address prints before the dev server's output.
      if (options.studio && !studioStarted) {
        studioStarted = true;
        void startDevStudio(options).then(
          (running) => {
            if (stopping) return void running.close();
            studio = running;
            if (look.on) console.log(`${about("Studio", look.link(`${running.origin}/`))}\n`);
            else {
              for (const line of studioLines(running.origin, command !== undefined)) {
                console.log(line);
              }
            }
            if (studioStale) restartStudio?.();
            startServerIfReady?.();
          },
          (error: unknown) => {
            reportError(asGraftError(error), false);
            if (server) stopServer(server, "SIGTERM");
            else stop(1);
          },
        );
        return;
      }
      if (options.studio && !studio) return;
      if (!command || server) return;
      const started = startServer(command, options.cwd);
      server = started;
      started.once("exit", (code, signal) => {
        if (stopping) return stop(0);
        const how = signal === null ? `exited with ${code ?? 0}` : `was stopped by ${signal}`;
        note(`${command.join(" ")} ${how}; stopping graft dev.`);
        stop(code ?? 1);
      });
      started.once("error", (error) => {
        reportError(
          new GraftError({
            code: "USAGE_INVALID",
            message: `graft dev could not start \`${command.join(" ")}\`: ${error.message}.`,
            fix: "Check the command after `--` is installed (run it on its own to see), or drop `--` and what follows to only recompile.",
            details: { command },
          }),
          false,
        );
        stop(127);
      });
    };
    restartStudio = (): void => {
      if (!studioStarted || stopping) return;
      const running = studio;
      if (!running) {
        // Still starting, on the config from before this change.
        studioStale = true;
        return;
      }
      studio = undefined;
      studioStale = false;
      void running
        .close()
        .then(() => startDevStudio(options))
        .then(
          (restarted) => {
            if (stopping) return void restarted.close();
            studio = restarted;
            note(`Studio restarted with the new ${basename(configPath)}`);
            if (studioStale) restartStudio?.();
            // The dev server waits for the first Studio, and this may be it.
            startServerIfReady?.();
          },
          (error: unknown) => {
            reportError(asGraftError(error), false);
            if (server) stopServer(server, "SIGTERM");
            else stop(1);
          },
        );
    };
    startServerIfReady();
  });

  await studio?.close();
  await branch?.close();
  await control?.close();
  return exitCode;
}

/** Start Studio for `graft dev --studio`, turning a port that is taken into a Graft error. */
async function startDevStudio(options: DevCommandOptions): Promise<RunningStudio> {
  const { startStudio } = await import("./studio");
  const port = options.studioPort ?? Number(process.env.GRAFT_STUDIO_PORT ?? 4983);
  try {
    return await startStudio({ cwd: options.cwd, branchId: options.branchId, port });
  } catch (error) {
    // SAFETY: a listen failure is a Node system error; anything else has no
    // `code`, reads as undefined, and is rethrown as it is.
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
    throw new GraftError({
      code: "USAGE_INVALID",
      message: `Studio could not start: port ${port} is already in use.`,
      fix: "Stop what is using it (often another `npm run dev` or `graft studio`), or set GRAFT_STUDIO_PORT to a free port, then run it again.",
      details: { port },
    });
  }
}

function asGraftError(error: unknown): GraftError {
  if (error instanceof GraftError) return error;
  return new GraftError({
    code: "USAGE_INVALID",
    message: `Studio could not start: ${error instanceof Error ? error.message : String(error)}.`,
    fix: "Run `npx graft studio` on its own to see the whole error.",
  });
}

/** What `graft dev --studio` prints once Studio is up: where it is, and the first edit to try. */
export function studioLines(origin: string, withSite: boolean): string[] {
  return [
    `Studio: ${origin}/`,
    withSite
      ? "Try it: open Studio, change a title and save, then reload the site."
      : "Try it: open Studio, change a title and save. graft dev recompiles the content.",
  ];
}

/**
 * Start the site's dev server with this terminal. Through a shell on Windows
 * only, where `next` is `next.cmd`; elsewhere the arguments pass through as
 * typed, spaces included.
 */
function startServer(command: readonly string[], cwd: string): ChildProcess {
  const [file = "", ...args] = command;
  if (!lookFor(process.stdout).on) console.log(`Starting ${command.join(" ")}`);
  return spawn(file, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
}

/**
 * Stop the dev server. On Windows it runs through a shell, and a signal to
 * the shell leaves the server it started running, so the whole tree goes.
 */
function stopServer(server: ChildProcess, signal: NodeJS.Signals): void {
  if (process.platform === "win32" && server.pid !== undefined) {
    spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  server.kill(signal);
}

/** How often `graft dev` asks whether anything was published in a database-sourced project. */
const ANNOUNCE_MS = 5_000;

/** One line per publisher: who published what, and the command that brings it into the files. */
export function announce(
  changes: ReadonlyArray<{ path: string; version: string | null; publishedBy: string | null }>,
): string[] {
  if (changes.length === 0) return [];
  const byWho = new Map<string, Set<string>>();
  for (const change of changes) {
    const who = terminalSafe(change.publishedBy ?? "Someone");
    const doc = terminalSafe(change.path.replace(/\.mdx?$/, ""));
    byWho.set(
      who,
      (byWho.get(who) ?? new Set()).add(change.version === null ? `${doc} (deleted)` : doc),
    );
  }
  const lines = [...byWho].map(([who, docs]) => `${who} published ${[...docs].join(", ")}.`);
  lines.push("Run graft pull to bring it into your files.");
  return lines;
}
