/**
 * One thing at a time, per key.
 *
 * A save checks the files, writes one, then updates the index. Two of those
 * at once each check a tree the other is about to change: one deletes a
 * category while the other points a product at it, and both pass. Studio, a
 * local MCP server and `graft migrate` take turns through here instead,
 * whether they share a process or not. An editor or `git pull` takes no turn:
 * the version check in `ContentStore.write` is what catches those.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { GraftError } from "@usegraft/contracts";
import { tryFileLock } from "@usegraft/db/static";

const last = new Map<string, Promise<unknown>>();

/** Run `work` after everything already waiting under `key`. A failure doesn't stop the next. */
export async function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = last.get(key) ?? Promise.resolve();
  const run = before.then(work);
  // What the next one waits for: the end of this one, however it ends.
  const ended = run.then(
    () => undefined,
    () => undefined,
  );
  last.set(key, ended);
  try {
    return await run;
  } finally {
    if (last.get(key) === ended) last.delete(key);
  }
}

/** How often to look whether another program is done, and how long to keep looking. */
const LOCK_POLL_MS = 25;
const LOCK_PATIENCE_MS = 60_000;

/**
 * `inTurn` for everything that writes a checkout's content folder, in this
 * program and in any other. Not to be nested: the inner call would wait for
 * the outer one, which waits for it.
 */
export function writingContent<T>(
  contentDir: string,
  work: () => Promise<T>,
  options: { patienceMs?: number } = {},
): Promise<T> {
  return inTurn(`content:${resolve(contentDir)}`, async () => {
    const release = await lockCheckout(contentDir, options.patienceMs ?? LOCK_PATIENCE_MS);
    try {
      return await work();
    } finally {
      release();
    }
  });
}

/**
 * The lock file for a content folder. Found from the folder alone, so every
 * program that writes it agrees. Inside `.git`, where it can't be committed or
 * show up in `git status`; beside the folder when there is no repository.
 */
export function contentLockPath(contentDir: string): string {
  const content = existsSync(contentDir) ? realpathSync(contentDir) : resolve(contentDir);
  for (let dir = content; ; dir = dirname(dir)) {
    const gitDir = gitDirOf(dir);
    if (gitDir) {
      // One repository can hold several projects.
      const id = createHash("sha256").update(relative(dir, content)).digest("hex").slice(0, 12);
      return join(gitDir, `graft-write-${id}.lock`);
    }
    if (dirname(dir) === dir) return join(dirname(content), ".graft", "write.lock");
  }
}

/** The `.git` folder of a checkout, following the pointer file a worktree has instead. */
function gitDirOf(dir: string): string | null {
  const path = join(dir, ".git");
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isDirectory()) return path;
  const pointer = /^gitdir: (.+)$/m.exec(readFileSync(path, "utf8"))?.[1];
  return pointer ? resolve(dir, pointer.trim()) : null;
}

async function lockCheckout(contentDir: string, patienceMs: number): Promise<() => void> {
  const path = contentLockPath(contentDir);
  const deadline = Date.now() + patienceMs;
  for (;;) {
    let release: (() => void) | null;
    try {
      release = tryFileLock(path);
    } catch {
      // No lock file can be made here, as on a read-only disk. The write itself
      // then says what is wrong, with a fix for it.
      return () => undefined;
    }
    if (release) return release;
    if (Date.now() >= deadline) {
      throw new GraftError({
        code: "CONTENT_CONFLICT",
        message: `Another Graft program has been writing ${contentDir} for ${Math.round(patienceMs / 1000)} seconds.`,
        fix: "Nothing was written. Wait for the other program (Studio, graft mcp or graft migrate) to finish, or stop it, then try again.",
        details: { contentDir, lock: path },
      });
    }
    await new Promise((done) => setTimeout(done, LOCK_POLL_MS));
  }
}
