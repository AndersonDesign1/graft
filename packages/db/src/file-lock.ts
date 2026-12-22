import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { GraftError } from "@usegraft/contracts";
import { withoutSqliteWarning } from "./sqlite-warning";

interface LockDatabase {
  exec(sql: string): void;
  close(): void;
}

/** SQLITE_BUSY: another connection holds the lock. */
const BUSY = 5;

/**
 * Take the lock on `path` if nobody has it: a function that releases it, or
 * null when it is taken, by this process or another. Never waits.
 *
 * Node has no file lock of its own, but SQLite takes a real one for its
 * transactions. The operating system drops it when the process ends, so a
 * program that was killed leaves nothing to clean up. The empty file stays:
 * deleting it would let two programs lock two different files.
 */
export function tryFileLock(path: string): (() => void) | null {
  const sqlite = withoutSqliteWarning(() => process.getBuiltinModule?.("node:sqlite"));
  if (!sqlite) {
    throw new GraftError({
      code: "STATIC_INDEX_UNSUPPORTED",
      message: `Locking a checkout needs the node:sqlite built-in, which this Node (${process.version}) does not provide.`,
      fix: "Upgrade Node to 22.16+ (24 LTS recommended).",
      details: { node: process.version },
    });
  }
  let db: LockDatabase | undefined;
  try {
    mkdirSync(dirname(path), { recursive: true });
    db = new sqlite.DatabaseSync(path);
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db?.close();
    if (error instanceof Error && "errcode" in error && error.errcode === BUSY) return null;
    throw new GraftError({
      code: "CONTENT_TREE_READ_ONLY",
      message: `Cannot make the lock file ${path}: ${error instanceof Error ? error.message : String(error)}.`,
      fix: "Make its folder writable for the user running Graft, or run Graft where the checkout is writable.",
      details: { path },
    });
  }
  const held = db;
  return () => held.close(); // rolls back an empty transaction, which frees the lock
}
