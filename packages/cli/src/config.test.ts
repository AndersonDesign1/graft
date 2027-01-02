import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GraftError } from "@usegraft/core/contracts";
import { describe, expect, it } from "vitest";
import { findConfig, loadConfig, requireDatabaseUrl } from "./config";

const here = fileURLToPath(new URL(".", import.meta.url));
const fixtures = resolve(here, "../test/fixtures");

function graftErrorCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof GraftError) return error.code;
    throw error;
  }
  throw new Error("expected a GraftError");
}

async function graftErrorCodeAsync(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof GraftError) return error.code;
    throw error;
  }
  throw new Error("expected a GraftError");
}

describe("findConfig", () => {
  it("finds graft.config.ts in the starting directory", () => {
    expect(findConfig(join(fixtures, "basic"))).toBe(join(fixtures, "basic", "graft.config.ts"));
  });

  it("walks up from a nested directory", () => {
    expect(findConfig(join(fixtures, "basic", "content", "pages"))).toBe(
      join(fixtures, "basic", "graft.config.ts"),
    );
  });

  it("throws CONFIG_NOT_FOUND with a fix when no config exists", () => {
    expect(graftErrorCode(() => findConfig(tmpdir()))).toBe("CONFIG_NOT_FOUND");
  });
});

describe("loadConfig", () => {
  it("loads collections and defaults contentDir to <project>/content", async () => {
    const config = await loadConfig(join(fixtures, "basic", "graft.config.ts"));
    expect(Object.keys(config.collections)).toEqual(["pages"]);
    expect(config.collections.pages?.name).toBe("pages");
    expect(config.projectDir).toBe(join(fixtures, "basic"));
    expect(config.contentDir).toBe(join(fixtures, "basic", "content"));
    expect(config.functions).toEqual({});
  });

  it("respects an exported contentDir", async () => {
    const config = await loadConfig(join(fixtures, "custom-dir", "graft.config.ts"));
    expect(config.contentDir).toBe(join(fixtures, "custom-dir", "docs"));
  });

  it("rejects a config whose collections are not defineCollection results", async () => {
    expect(
      await graftErrorCodeAsync(() => loadConfig(join(fixtures, "invalid", "graft.config.ts"))),
    ).toBe("CONFIG_INVALID");
  });

  it("rejects a config that throws at import time", async () => {
    expect(
      await graftErrorCodeAsync(() => loadConfig(join(fixtures, "broken", "graft.config.ts"))),
    ).toBe("CONFIG_INVALID");
  });
});

describe("index config", () => {
  it("defaults to postgres when the config omits `index`", async () => {
    const config = await loadConfig(findConfig(join(fixtures, "basic")));
    expect(config.index).toEqual({ driver: "postgres" });
  });

  it('resolves `index = "static"` to the default artifact path', async () => {
    const dir = join(fixtures, "static-basic");
    const config = await loadConfig(findConfig(dir));
    expect(config.index).toEqual({ driver: "static", path: join(dir, ".graft", "index.db") });
  });

  it("refuses a static project that declares functions or db-authoritative collections", async () => {
    const load = () => loadConfig(findConfig(join(fixtures, "static-with-functions")));
    expect(await graftErrorCodeAsync(load)).toBe("NEEDS_DATABASE");
    // The message must name what forced the upgrade, and the fix the order to do it in.
    const error = (await load().catch((e: unknown) => e)) as GraftError;
    expect(error.message).toContain('"orders"');
    expect(error.message).toContain('"countPages"');
    expect(error.fix).toContain("graft db migrate");
  });
});

describe("requireDatabaseUrl", () => {
  it("throws ENV_VAR_MISSING when DATABASE_URL is unset", () => {
    const previous = process.env.DATABASE_URL;
    delete process.env.DATABASE_URL;
    try {
      expect(graftErrorCode(() => requireDatabaseUrl())).toBe("ENV_VAR_MISSING");
    } finally {
      if (previous !== undefined) process.env.DATABASE_URL = previous;
    }
  });

  it("returns the value when set", () => {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgres://example";
    try {
      expect(requireDatabaseUrl()).toBe("postgres://example");
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  });
});

describe("loadConfig — approvalPolicy", () => {
  // It lives in config rather than GRAFT_APPROVAL_POLICY on purpose: this is
  // the setting that turns off the human gate on irreversible work, and a
  // dashboard variable never reaches a diff or a reviewer.
  it('defaults to "none" when the project does not export it', async () => {
    const config = await loadConfig(join(fixtures, "basic", "graft.config.ts"));
    expect(config.approvalPolicy).toBe("none");
  });

  it('reads "unattended" from the project', async () => {
    const config = await loadConfig(join(fixtures, "approval-unattended", "graft.config.ts"));
    expect(config.approvalPolicy).toBe("unattended");
  });

  it("refuses an unrecognised value rather than defaulting it", async () => {
    // Defaulting a typo here would quietly pick a policy nobody wrote down. The
    // safe direction is not obviously "none" either: someone typing "unatended"
    // wanted the gate off, and silently gating instead breaks their scheduled
    // job at 3am. Refusing says so at boot.
    expect(
      await graftErrorCodeAsync(() =>
        loadConfig(join(fixtures, "approval-bad", "graft.config.ts")),
      ),
    ).toBe("CONFIG_INVALID");
  });

  it("names all three valid values in the fix", async () => {
    try {
      await loadConfig(join(fixtures, "approval-bad", "graft.config.ts"));
      expect.unreachable("should have thrown");
    } catch (error) {
      // SAFETY: parseApprovalPolicy throws GraftError on this fixture, and the
      // unreachable() above fails the test if it threw nothing at all.
      const fix = (error as GraftError).fix ?? "";
      expect(fix).toContain("none");
      expect(fix).toContain("human");
      expect(fix).toContain("unattended");
    }
  });
});

describe("loadConfig — content", () => {
  it("defaults to git, where the files are authoritative, with the review rule on", async () => {
    const config = await loadConfig(join(fixtures, "basic", "graft.config.ts"));
    expect(config.content).toEqual({ source: "git", review: { deletes: true, overLines: 200 } });
  });

  it("reads a database source from the project", async () => {
    const config = await loadConfig(join(fixtures, "content-database", "graft.config.ts"));
    expect(config.content.source).toBe("database");
  });

  it("turns the review rule off with review: false", async () => {
    const config = await loadConfig(join(fixtures, "content-review-off", "graft.config.ts"));
    expect(config.content.review).toBe(false);
  });

  it("reads a review rule and a mirror", async () => {
    const config = await loadConfig(join(fixtures, "content-mirror", "graft.config.ts"));
    expect(config.content).toEqual({
      source: "database",
      review: { deletes: true, overLines: 50, collections: ["legal"] },
      mirror: { mode: "batch", via: "pull-request", everyMinutes: 30 },
    });
  });

  it("refuses a mirror on a project whose content is already in git", async () => {
    expect(
      await graftErrorCodeAsync(() =>
        loadConfig(join(fixtures, "content-mirror-git", "graft.config.ts")),
      ),
    ).toBe("CONFIG_INVALID");
  });

  it("refuses a mirror interval longer than a week", async () => {
    expect(
      await graftErrorCodeAsync(() =>
        loadConfig(join(fixtures, "content-mirror-forever", "graft.config.ts")),
      ),
    ).toBe("CONFIG_INVALID");
  });

  it("refuses an unknown source rather than falling back to git", async () => {
    // Falling back would have a hosted Studio write files that nothing commits.
    expect(
      await graftErrorCodeAsync(() => loadConfig(join(fixtures, "content-bad", "graft.config.ts"))),
    ).toBe("CONFIG_INVALID");
  });

  it("refuses a database source on the static index, which has no database", async () => {
    expect(
      await graftErrorCodeAsync(() =>
        loadConfig(join(fixtures, "content-database-static", "graft.config.ts")),
      ),
    ).toBe("CONFIG_INVALID");
  });
});

describe("loadConfig — mdxTrust", () => {
  it('defaults to "restricted" when the project does not export it', async () => {
    const config = await loadConfig(join(fixtures, "basic", "graft.config.ts"));
    expect(config.mdxTrust).toBe("restricted");
  });

  it('reads "full" from the project', async () => {
    const config = await loadConfig(join(fixtures, "mdx-full", "graft.config.ts"));
    expect(config.mdxTrust).toBe("full");
  });

  it("refuses an unrecognised value rather than defaulting it", async () => {
    // A typo that fell back to the default would silently re-impose the
    // restriction someone was deliberately lifting, and the failure would show
    // up as a compile error in content they had just been told was allowed.
    expect(
      await graftErrorCodeAsync(() => loadConfig(join(fixtures, "mdx-bad", "graft.config.ts"))),
    ).toBe("CONFIG_INVALID");
  });

  it("names both valid values in the fix", async () => {
    try {
      await loadConfig(join(fixtures, "mdx-bad", "graft.config.ts"));
      expect.unreachable("should have thrown");
    } catch (error) {
      // SAFETY: parseMdxTrust throws GraftError on this fixture, and the
      // unreachable() above fails the test if it threw nothing at all.
      const fix = (error as GraftError).fix ?? "";
      expect(fix).toContain("restricted");
      expect(fix).toContain("full");
    }
  });
});
