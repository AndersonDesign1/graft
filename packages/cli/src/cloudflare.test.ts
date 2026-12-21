/**
 * The Worker entry without a database: what it refuses before any request
 * reaches Postgres. The full path is cloudflare.integration.test.ts.
 */
import { defineCollection, field } from "@usegraft/core";
import { describe, expect, it } from "vitest";
import { createGraftWorker, type GraftWorkerEnv } from "./cloudflare";

const pages = defineCollection({
  name: "pages",
  description: "Pages.",
  fields: { title: field.string({ description: "Title." }) },
});
const ctx = { waitUntil: () => {} };

describe("createGraftWorker", () => {
  it("refuses a project whose content is in git, which a Worker cannot keep", () => {
    expect(() => createGraftWorker({ project: { collections: { pages } } })).toThrow(
      expect.objectContaining({ code: "CONFIG_INVALID" }),
    );
  });

  it("checks graft.config the way the CLI does", () => {
    expect(() =>
      createGraftWorker({ project: { collections: {}, content: { source: "database" } } }),
    ).toThrow(expect.objectContaining({ code: "CONFIG_INVALID" }));
  });

  it("answers with the missing binding when there is no HYPERDRIVE", async () => {
    const worker = createGraftWorker({
      project: { collections: { pages }, content: { source: "database" } },
    });
    const response = await worker.fetch(
      new Request("https://cms.example.com/healthz"),
      {} as GraftWorkerEnv,
      ctx,
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "ENV_VAR_MISSING",
      details: { binding: "HYPERDRIVE" },
    });
  });
});
