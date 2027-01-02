/**
 * What a token's scopes allow on the MCP tools: reading takes a read scope,
 * and a write that goes live at once (a project with no draft store) takes the
 * publish scope.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContentStore } from "@usegraft/core/compiler";
import { defineCollection, field } from "@usegraft/core";
import type { Database } from "@usegraft/core/db";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGraftMcp } from "./server";

const pages = defineCollection({
  name: "pages",
  fields: { title: field.string() },
});

/** A database that serves nothing: a read that gets past the scope check fails on it. */
const emptyDb = new Proxy({} as Database, {
  get() {
    throw new Error("reached the database");
  },
});

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "graft-mcp-scopes-"));
  mkdirSync(join(dir, "pages"));
  writeFileSync(join(dir, "pages", "home.mdx"), "---\ntitle: Home\n---\nWelcome\n");
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function connect(scopes: readonly string[], store?: ContentStore) {
  const server = createGraftMcp({
    contentDir: dir,
    collections: { pages },
    db: emptyDb,
    audit: false,
    actor: () => ({ kind: "agent", id: "bot", scopes }),
    connectionActor: { kind: "agent", id: "bot", scopes },
    ...(store ? { source: "database" as const, store } : {}),
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "scoped", version: "0.0.0" });
  await client.connect(clientTransport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as {
      isError?: boolean;
      content: { text: string }[];
    };
    const text = result.content[0]?.text ?? "{}";
    return {
      isError: result.isError === true,
      // A call that got past the scope check can fail on the empty database
      // with plain text; that is not a refusal.
      payload: (() => {
        try {
          return JSON.parse(text);
        } catch {
          return { error: "NOT_JSON", message: text };
        }
      })(),
    };
  };
  return { client, call };
}

const databaseStore: ContentStore = {
  kind: "database",
  info: () => ({ kind: "database", branch: "main", publishMode: "direct" }),
  read: async () => null,
  write: async () => ({ version: null }),
  entries: async () => [],
};

const write = {
  collection: "pages",
  slug: "new",
  data: { title: "New" },
  body: "x",
};

describe("a write that goes live at once", () => {
  it("needs the publish scope on a project with no draft store", async () => {
    const { call } = await connect(["content:write"]);
    const { isError, payload } = await call("write_content", write);
    expect(isError).toBe(true);
    expect(payload.error).toBe("UNAUTHORIZED");
    expect(payload.fix).toContain("content:publish");
    expect(payload.fix).toContain("GitHub or database store");
  });

  it("goes through with the publish scope", async () => {
    const { call } = await connect(["content:write", "content:publish"]);
    // Past the scope check the write compiles into the (absent) index; what
    // matters here is that the refusal is not an UNAUTHORIZED.
    const { payload } = await call("write_content", write);
    expect(payload.error).not.toBe("UNAUTHORIZED");
  });

  it("stays a draft with the write scope alone when a store keeps drafts", async () => {
    const { call } = await connect(["content:write"], databaseStore);
    const { isError, payload } = await call("write_content", write);
    expect(isError).toBe(false);
    expect(payload.written).toBe("pages/new.mdx");
  });
});

describe("reading content", () => {
  const reads: Array<[string, Record<string, unknown>]> = [
    ["list_content", { collection: "pages" }],
    ["get_content", { collection: "pages", slug: "home" }],
    ["search_content", { query: "welcome" }],
    ["list_approvals", {}],
    ["list_branches", {}],
    ["list_compilations", {}],
  ];

  it.each(reads)("refuses %s to a token with no scopes", async (tool, args) => {
    const { call } = await connect([]);
    const { isError, payload } = await call(tool, args);
    expect(isError).toBe(true);
    expect(payload.error).toBe("UNAUTHORIZED");
    expect(payload.fix).toContain("studio:read");
  });

  it("refuses the document resources to a token with no scopes", async () => {
    const { client } = await connect([]);
    await expect(client.readResource({ uri: "graft://main/pages/home" })).rejects.toThrow(
      /read access/,
    );
    await expect(client.listResources()).rejects.toThrow(/read access/);
  });

  it.each([["studio:read"], ["content:write"], ["content:publish"]])(
    "lets a token with %s read",
    async (scope) => {
      const { call } = await connect([scope]);
      const { isError, payload } = await call("get_content", {
        collection: "pages",
        slug: "home",
      });
      expect(isError).toBe(false);
      expect(payload.data).toEqual({ title: "Home" });
    },
  );
});

describe("discarding drafts that other callers share", () => {
  const discarded: string[][] = [];
  const sharedDrafts: ContentStore = {
    ...databaseStore,
    drafts: {
      changes: async () => [],
      readPublished: async () => null,
      publish: async () => ({ published: [], mode: "direct" }) as never,
      discard: async (_actor, paths) => {
        discarded.push(paths);
      },
      reviews: async () => [],
    },
  };

  it("needs the publish scope when drafts are in the database", async () => {
    const { call } = await connect(["content:write"], sharedDrafts);
    const { isError, payload } = await call("discard_drafts", { paths: ["pages/home.mdx"] });
    expect(isError).toBe(true);
    expect(payload.error).toBe("UNAUTHORIZED");
    expect(payload.fix).toContain("content:publish");
    expect(discarded).toEqual([]);
  });

  it("goes through with the publish scope", async () => {
    const { call } = await connect(["content:write", "content:publish"], sharedDrafts);
    const { isError } = await call("discard_drafts", { paths: ["pages/home.mdx"] });
    expect(isError).toBe(false);
    expect(discarded).toEqual([["pages/home.mdx"]]);
  });
});

describe("who a draft belongs to", () => {
  const jwt = (claims: Record<string, string>) => {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    return `${part({ alg: "none" })}.${part(claims)}.sig`;
  };

  async function draftOwner(bearer: string, id: string): Promise<string | undefined> {
    let owner: string | undefined;
    const store: ContentStore = {
      ...databaseStore,
      write: async (_path, _raw, options) => {
        owner = options.actor.id;
        return { version: null };
      },
    };
    const server = createGraftMcp({
      contentDir: dir,
      collections: { pages },
      db: emptyDb,
      audit: false,
      source: "database",
      store,
      defaultAuthorization: `Bearer ${bearer}`,
      actor: () => ({ kind: "agent", id, scopes: ["content:write"] }),
      connectionActor: { kind: "agent", id, scopes: ["content:write"] },
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "owner", version: "0.0.0" });
    await client.connect(clientTransport);
    await client.callTool({ name: "write_content", arguments: write });
    return owner;
  }

  it("keeps an issuer's subject apart from a person with the same name", async () => {
    const owner = await draftOwner(jwt({ iss: "https://idp.example", sub: "octocat" }), "octocat");
    expect(owner).toBe("https://idp.example#octocat");
  });

  it("keeps two issuers' identical subjects apart", async () => {
    const one = await draftOwner(jwt({ iss: "https://a.example", sub: "bot" }), "bot");
    const two = await draftOwner(jwt({ iss: "https://b.example", sub: "bot" }), "bot");
    expect(one).not.toBe(two);
  });

  it("leaves a Studio agent token's own id alone", async () => {
    expect(await draftOwner("graft_at_abc", "token:1234")).toBe("token:1234");
  });
});
