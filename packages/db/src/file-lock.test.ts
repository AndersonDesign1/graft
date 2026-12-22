import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tryFileLock } from "./file-lock";

describe("tryFileLock", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "graft-lock-"));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it("gives the lock to one at a time", () => {
    const path = join(dir, "sub", "write.lock");
    const release = tryFileLock(path);
    expect(release).not.toBeNull();
    expect(tryFileLock(path)).toBeNull();
    release?.();
    const again = tryFileLock(path);
    expect(again).not.toBeNull();
    again?.();
  });

  it("says how to get node:sqlite when this Node has none", () => {
    vi.spyOn(process, "getBuiltinModule").mockReturnValue(undefined);
    expect(() => tryFileLock(join(dir, "write.lock"))).toThrow(
      expect.objectContaining({
        code: "STATIC_INDEX_UNSUPPORTED",
        fix: expect.stringContaining("22.16"),
      }),
    );
  });

  it("says which file it could not make", () => {
    writeFileSync(join(dir, "taken"), "a file, so nothing can be made under it");
    expect(() => tryFileLock(join(dir, "taken", "write.lock"))).toThrow(
      expect.objectContaining({
        code: "CONTENT_TREE_READ_ONLY",
        message: expect.stringContaining("write.lock"),
      }),
    );
  });
});
