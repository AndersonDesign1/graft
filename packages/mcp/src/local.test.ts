/**
 * The CLI calls tools through `openLocalTools`, an agent through a server.
 * Whatever one answers, lists or refuses, the other has to as well.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GraftError } from "@usegraft/core/contracts";
import { defineCollection, field } from "@usegraft/core";
import type { MdxScanCache, MdxScanResult } from "@usegraft/core/mdx";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectInProcess } from "./client";
import { openLocalTools } from "./local";
import { createGraftMcp, type GraftMcpOptions } from "./server";
import type { ToolClient } from "./tool-client";

let dir: string;
let options: GraftMcpOptions;
let local: ToolClient;
let served: ToolClient;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "graft-mcp-local-"));
  mkdirSync(join(dir, "content", "pages"), { recursive: true });
  writeFileSync(
    join(dir, "content", "pages", "home.mdx"),
    '---\ntitle: Home\npublished: "2026-01-02T10:00:00Z"\n---\n\nHello, reader.\n',
  );
  options = {
    name: "graft",
    contentDir: join(dir, "content"),
    projectDir: dir,
    collections: {
      pages: defineCollection({
        name: "pages",
        fields: { title: field.string(), published: field.datetime({ optional: true }) },
      }),
    },
    staticIndexPath: join(dir, ".graft", "index.db"),
  };
  local = openLocalTools(options);
  served = await connectInProcess(createGraftMcp(options));
  await local.call("write_content", {
    collection: "pages",
    slug: "about",
    data: { title: "About" },
    body: "Who we are.",
  });
});

afterAll(async () => {
  await local.close();
  await served.close();
  rmSync(dir, { recursive: true, force: true });
});

/** What a call came to: its answer, or the error a person would read. */
async function outcome(tools: ToolClient, name: string, input?: Record<string, unknown>) {
  try {
    return { answer: await tools.call(name, input) };
  } catch (error) {
    expect(error).toBeInstanceOf(GraftError);
    return { error: (error as GraftError).toJSON() };
  }
}

describe("openLocalTools", () => {
  it("lists the tools a server lists, in the same order and words", async () => {
    expect(await local.tools()).toEqual(await served.tools());
  });

  it.each<[string, Record<string, unknown>?]>([
    ["list_collections"],
    ["list_content", { collection: "pages" }],
    ["get_content", { collection: "pages", slug: "home" }],
    ["search_content", { query: "reader" }],
    ["describe_schema"],
    ["list_functions"],
    ["list_packages"],
    ["list_registry"],
    ["setup_status"],
    ["explain_error", { code: "CONFIG_NOT_FOUND" }],
    // Failures a tool makes, and ones made before it runs.
    ["get_content", { collection: "pages", slug: "missing" }],
    ["get_content", { collection: "nope", slug: "home" }],
    ["get_content", { collection: "pages" }],
    ["get_content", {}],
    ["get_content", { collection: 1, slug: ["home"] }],
    ["write_content", { collection: "pages", slug: "../out", data: { title: "x" } }],
    ["write_content", { collection: "pages", slug: "bad", data: {}, body: "" }],
    ["write_content", { collection: "pages", slug: "bad", data: { title: "x" }, body: "{1}" }],
    ["delete_content", { collection: "pages", slug: "home" }],
    ["list_branches"],
    ["list_drafts"],
    ["no_such_tool"],
  ])("answers %s %j as the server does", async (name, input) => {
    expect(await outcome(local, name, input)).toEqual(await outcome(served, name, input));
  });

  it("scans what a write sends, and takes the rest from the cache it was given", async () => {
    const asked: string[] = [];
    const results = new Map<string, MdxScanResult>();
    const mdxScanCache: MdxScanCache = {
      get(body) {
        asked.push(body);
        return results.get(body);
      },
      set: (body, result) => void results.set(body, result),
    };
    const tools = openLocalTools({ ...options, mdxScanCache });
    const input = { collection: "pages", slug: "cached", data: { title: "Cached" } };
    await tools.call("write_content", { ...input, body: "Uses <Chart /> once." });
    expect([...results.keys()]).toEqual(["Uses <Chart /> once."]);

    // A cache that vouches for a body does not let a write of it through.
    results.set("Run {process.exit(1)}", []);
    asked.length = 0;
    await expect(
      tools.call("write_content", { ...input, body: "Run {process.exit(1)}" }),
    ).rejects.toMatchObject({ code: "INPUT_VALIDATION_FAILED" });
    expect(asked).toEqual([]);
  });
});
