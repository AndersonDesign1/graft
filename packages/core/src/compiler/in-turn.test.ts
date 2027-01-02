import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { contentLockPath, inTurn, writingContent } from "./in-turn";
import { packageRoot } from "../package-root";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("inTurn", () => {
  it("runs work under one key one at a time, in the order it was asked for", async () => {
    const gate = deferred();
    const log: string[] = [];
    const first = inTurn("a", async () => {
      log.push("first starts");
      await gate.promise;
      log.push("first ends");
    });
    const second = inTurn("a", async () => log.push("second"));
    // Another key isn't held up.
    await inTurn("b", async () => log.push("other key"));
    gate.resolve();
    await Promise.all([first, second]);
    expect(log).toEqual(["first starts", "other key", "first ends", "second"]);
  });

  it("gives a failure to its own caller, and goes on with the next", async () => {
    const failing = inTurn("a", async () => {
      throw new Error("disk full");
    });
    const next = inTurn("a", async () => "saved");
    await expect(failing).rejects.toThrow("disk full");
    expect(await next).toBe("saved");
  });
});

describe("writingContent", () => {
  let project: string;
  let content: string;

  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), "graft-turn-"));
    content = join(project, "content");
    mkdirSync(content);
    mkdirSync(join(project, ".git"));
  });

  afterEach(() => rmSync(project, { recursive: true, force: true }));

  /** Another program, such as `graft mcp`, in the middle of a write. It runs the built package, as one would. */
  async function otherProgram() {
    const code = `import { tryFileLock } from "./dist/db/static.js";
      const release = tryFileLock(process.argv[1]);
      process.stdin.once("data", () => { release(); process.exit(0); });
      console.log(release ? "writing" : "refused");`;
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", code, contentLockPath(content)],
      { cwd: packageRoot(import.meta.url), stdio: ["pipe", "pipe", "inherit"] },
    );
    const [said] = await once(child.stdout, "data");
    expect(String(said).trim()).toBe("writing");
    return child;
  }

  it("knows one content folder by any path to it", async () => {
    const gate = deferred();
    const log: string[] = [];
    const first = writingContent(content, async () => {
      await gate.promise;
      log.push("first");
    });
    const second = writingContent(join(project, "x", "..", "content/"), async () =>
      log.push("second"),
    );
    mkdirSync(join(project, "other"));
    await writingContent(join(project, "other"), async () => undefined);
    gate.resolve();
    await Promise.all([first, second]);
    expect(log).toEqual(["first", "second"]);
  });

  it("waits for another program that is writing the same folder", async () => {
    const other = await otherProgram();
    const log: string[] = [];
    const mine = writingContent(content, async () => log.push("mine"));
    mkdirSync(join(project, "other"));
    await writingContent(join(project, "other"), async () => undefined);
    log.push("the other program ends");
    other.stdin.write("done");
    await mine;
    expect(log).toEqual(["the other program ends", "mine"]);
  });

  it("goes on when the program that was writing is killed", async () => {
    const other = await otherProgram();
    const mine = writingContent(content, async () => "saved");
    other.kill("SIGKILL");
    expect(await mine).toBe("saved");
  });

  it("gives up on a program that never finishes, having written nothing", async () => {
    const other = await otherProgram();
    let wrote = false;
    const mine = writingContent(content, async () => (wrote = true), { patienceMs: 0 });
    await expect(mine).rejects.toMatchObject({ code: "CONTENT_CONFLICT" });
    expect(wrote).toBe(false);
    other.stdin.write("done");
    await once(other, "exit");
    expect(await writingContent(content, async () => "saved")).toBe("saved");
  });

  it("keeps its lock out of the files a person sees", async () => {
    await writingContent(content, async () => undefined);
    expect(contentLockPath(content).startsWith(join(project, ".git"))).toBe(true);
    expect(existsSync(contentLockPath(content))).toBe(true);
    // Two projects in one repository don't hold each other up.
    expect(contentLockPath(project)).not.toBe(contentLockPath(content));
  });

  it("finds the lock of a worktree, and of a folder with no repository", () => {
    const worktree = join(project, "worktree");
    mkdirSync(join(worktree, "content"), { recursive: true });
    writeFileSync(join(worktree, ".git"), "gitdir: ../.git/worktrees/one\n");
    expect(contentLockPath(join(worktree, "content"))).toContain(".git/worktrees/one/graft-write-");
    rmSync(join(project, ".git"), { recursive: true });
    expect(contentLockPath(content)).toMatch(/\.graft\/write\.lock$/);
  });

  it("still runs the write where no lock file can be made", async () => {
    rmSync(join(project, ".git"), { recursive: true });
    writeFileSync(join(project, ".graft"), "a file, so nothing can be made under it");
    expect(await writingContent(content, async () => "ran")).toBe("ran");
  });
});
