import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitBlobSha } from "@usegraft/core/compiler";
import { afterEach, describe, expect, it } from "vitest";
import { localDrafts } from "./local-drafts";

const actor = { id: "me" };
let repo = "";

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

function init(commit: boolean): string {
  repo = mkdtempSync(join(tmpdir(), "graft-local-drafts-"));
  const content = join(repo, "content");
  mkdirSync(join(content, "docs"), { recursive: true });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Graft Test");
  git("config", "user.email", "test@graft.local");
  git("config", "commit.gpgsign", "false");
  if (commit) {
    writeFileSync(join(content, "docs", "kept.mdx"), "# Kept\n");
    git("add", "-A");
    git("commit", "-qm", "baseline");
  }
  return content;
}

afterEach(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
});

// Real git repositories: slow on Windows under a full parallel run.
describe("localDrafts", { timeout: 30_000 }, () => {
  it("gives modified and added drafts their version, and deletions null", async () => {
    const content = init(true);
    writeFileSync(join(content, "docs", "kept.mdx"), "# Kept, edited\n");
    writeFileSync(join(content, "docs", "new.mdx"), "# New\n");
    const changes = await localDrafts(content).changes(actor);
    expect(changes).toEqual([
      {
        path: "docs/kept.mdx",
        kind: "modified",
        version: gitBlobSha("# Kept, edited\n"),
        conflict: false,
      },
      { path: "docs/new.mdx", kind: "added", version: gitBlobSha("# New\n"), conflict: false },
    ]);
    unlinkSync(join(content, "docs", "kept.mdx"));
    expect((await localDrafts(content).changes(actor))[0]).toMatchObject({
      kind: "deleted",
      version: null,
    });
  });

  it("publishes a draft whose version is the one the person reviewed", async () => {
    const content = init(true);
    writeFileSync(join(content, "docs", "kept.mdx"), "# Kept, edited\n");
    const result = await localDrafts(content).publish({
      actor,
      paths: ["docs/kept.mdx"],
      expected: { "docs/kept.mdx": gitBlobSha("# Kept, edited\n") },
    });
    expect(result.published).toEqual(["docs/kept.mdx"]);
    expect(git("log", "--format=%s").trim().split("\n")).toHaveLength(2);
  });

  it("refuses a draft that changed after it was reviewed, and commits nothing", async () => {
    const content = init(true);
    writeFileSync(join(content, "docs", "kept.mdx"), "# Kept, edited\n");
    const reviewed = gitBlobSha("# Kept, edited\n");
    writeFileSync(join(content, "docs", "kept.mdx"), "# Kept, edited again\n");
    writeFileSync(join(content, "docs", "new.mdx"), "# New\n");
    await expect(
      localDrafts(content).publish({
        actor,
        paths: ["docs/kept.mdx", "docs/new.mdx"],
        expected: { "docs/kept.mdx": reviewed, "docs/new.mdx": gitBlobSha("# New\n") },
      }),
    ).rejects.toMatchObject({ code: "CONTENT_CONFLICT", details: { stale: ["docs/kept.mdx"] } });
    expect(git("log", "--format=%s").trim().split("\n")).toEqual(["baseline"]);
    expect(git("status", "--porcelain")).toContain("docs/new.mdx");
  });

  it("refuses a reviewed deletion once the file has content again", async () => {
    const content = init(true);
    writeFileSync(join(content, "docs", "kept.mdx"), "# Kept, back\n");
    await expect(
      localDrafts(content).publish({
        actor,
        paths: ["docs/kept.mdx"],
        expected: { "docs/kept.mdx": null },
      }),
    ).rejects.toMatchObject({ code: "CONTENT_CONFLICT", details: { stale: ["docs/kept.mdx"] } });
    expect(git("log", "--format=%s").trim()).toBe("baseline");
  });

  it("publishes both halves of a rename when each carries the version the list showed", async () => {
    const content = init(true);
    git("mv", "content/docs/kept.mdx", "content/docs/moved.mdx");
    const drafts = localDrafts(content);
    const listed = await drafts.changes(actor);
    expect(listed.map((c) => [c.path, c.version])).toEqual([
      ["docs/kept.mdx", null],
      ["docs/moved.mdx", gitBlobSha("# Kept\n")],
    ]);
    const result = await drafts.publish({
      actor,
      paths: ["docs/kept.mdx", "docs/moved.mdx"],
      expected: { "docs/kept.mdx": null, "docs/moved.mdx": gitBlobSha("# Kept\n") },
    });
    expect(result.commit).not.toBeNull();
    expect(git("log", "--format=%s").trim().split("\n")).toHaveLength(2);
  });

  it("discards a file staged as new and then deleted, even with no commits", async () => {
    // It reads as "deleted", and restoring it from HEAD failed: the path is
    // not in HEAD, and in a fresh repository there is no HEAD at all.
    const content = init(false);
    writeFileSync(join(content, "docs", "draft.mdx"), "# Draft\n");
    git("add", "-A");
    unlinkSync(join(content, "docs", "draft.mdx"));
    const drafts = localDrafts(content);
    expect((await drafts.changes(actor)).map((c) => c.path)).toEqual(["docs/draft.mdx"]);
    await drafts.discard(actor, ["docs/draft.mdx"]);
    expect(await drafts.changes(actor)).toEqual([]);
    expect(existsSync(join(content, "docs", "draft.mdx"))).toBe(false);
  });

  it("keeps a draft that was saved again after the person looked, and discards nothing", async () => {
    const content = init(true);
    const kept = join(content, "docs", "kept.mdx");
    writeFileSync(kept, "# Kept, edited\n");
    writeFileSync(join(content, "docs", "new.mdx"), "# New\n");
    const seen = {
      "docs/kept.mdx": gitBlobSha("# Kept, edited\n"),
      "docs/new.mdx": gitBlobSha("# New\n"),
    };
    writeFileSync(kept, "# Kept, edited by someone else\n");
    const drafts = localDrafts(content);
    await expect(
      drafts.discard(actor, Object.keys(seen), { expected: seen }),
    ).rejects.toMatchObject({ code: "CONTENT_CONFLICT" });
    expect((await drafts.changes(actor)).map((change) => change.path)).toEqual(Object.keys(seen));

    const current = { ...seen, "docs/kept.mdx": gitBlobSha("# Kept, edited by someone else\n") };
    await drafts.discard(actor, Object.keys(current), { expected: current });
    expect(await drafts.changes(actor)).toEqual([]);
  });
});
