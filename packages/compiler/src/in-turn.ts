/**
 * One thing at a time, per key, within this process.
 *
 * A save checks the files, writes one, then updates the index. Two of those
 * at once each check a tree the other is about to change: one deletes a
 * category while the other points a product at it, and both pass. Studio and
 * a local MCP server take turns through here instead. Work in another process
 * is not covered: git and the version check in `ContentStore.write` are what
 * catch that.
 */
import { resolve } from "node:path";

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

/**
 * `inTurn` for everything that writes a checkout's content folder. Not to be
 * nested: the inner call would wait for the outer one, which waits for it.
 */
export function writingContent<T>(contentDir: string, work: () => Promise<T>): Promise<T> {
  return inTurn(`content:${resolve(contentDir)}`, work);
}
