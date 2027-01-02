/**
 * Integration: what `graft approve` tells the person who approved (opt-in).
 * Run with: RUN_INTEGRATION=1 and DATABASE_URL set to a migrated database
 * (repo-root .env is auto-loaded).
 *
 * The person relays the next step to the caller, and most callers are agents
 * over MCP, which send the id as the `approval` argument rather than a header.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, createDbApprovalStore, type DbHandle } from "@usegraft/core/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { run } from "./cli";

const here = fileURLToPath(new URL(".", import.meta.url));
try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TIMEOUT = 60_000;
const BRANCH = "cli-approve-it";

describe.skipIf(!runIntegration)("graft approve (live)", () => {
  let handle: DbHandle;
  let cwd: string;

  beforeAll(async () => {
    // SAFETY: runIntegration is true only when DATABASE_URL is set.
    handle = createDb(process.env.DATABASE_URL as string);
    cwd = mkdtempSync(join(tmpdir(), "graft-approve-it-"));
  }, TIMEOUT);

  afterAll(async () => {
    await handle.sql.unsafe(`delete from approvals where branch_id = '${BRANCH}'`);
    await handle.close();
    rmSync(cwd, { recursive: true, force: true });
  }, TIMEOUT);

  it(
    "names the MCP argument, the CLI flag and the HTTP header for the retry",
    async () => {
      const id = await createDbApprovalStore(handle.db).request({
        branch: BRANCH,
        functionName: "delete_content",
        input: { collection: "posts", slug: "spring-sale" },
        inputCanonical: '{"collection":"posts","slug":"spring-sale"}',
        requestedByKind: "agent",
        requestedById: `agent-${randomUUID()}`,
        correlationId: randomUUID(),
      });
      const logs: string[] = [];
      const log = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
        logs.push(args.join(" "));
      });
      try {
        expect(await run(["approve", id], { cwd, updateNotice: async () => undefined })).toBe(0);
      } finally {
        log.mockRestore();
      }
      expect(logs[1]).toBe(
        `The caller can now retry the exact same request once with this id: the \`approval\` argument over MCP, \`--approval ${id}\` on the CLI, or the \`x-graft-approval: ${id}\` header over HTTP.`,
      );
    },
    TIMEOUT,
  );
});
