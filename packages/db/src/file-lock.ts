import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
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
  if (!sqlite) throw new Error(`node:sqlite is missing from Node ${process.version}`);
  mkdirSync(dirname(path), { recursive: true });
  const db: LockDatabase = new sqlite.DatabaseSync(path);
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db.close();
    if (error instanceof Error && "errcode" in error && error.errcode === BUSY) return null;
    throw error;
  }
  return () => db.close(); // rolls back an empty transaction, which frees the lock
}
