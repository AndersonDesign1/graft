// @vitest-environment node
// The handle has no DOM in it, and the same-origin test needs a runtime with
// no `location`, as during server rendering. jsdom would supply one.
/**
 * Unit: the type-inference pins (the no-codegen contract has to survive a
 * client that reads over HTTP exactly as it survives one that reads Postgres),
 * the configurations this package refuses, and a round trip through the
 * real content API handler — no network, no database, the actual wire format.
 */
import { createContentApiHandler } from "@usegraft/core/content-api";
import { defineCollection, field } from "@usegraft/core";
import type { AnyCollection, ClientOptions, Document, SearchHit } from "@usegraft/core/client";
import { describe, expect, expectTypeOf, it } from "vitest";
import { createGraft } from "./graft";

const docs = defineCollection({
  name: "docs",
  fields: { title: field.string(), order: field.number({ optional: true }) },
});

/**
 * The row shape taken from the reader contract rather than copied from it, so
 * a change to what an index row carries breaks this fixture at compile time.
 */
type Reader = NonNullable<ClientOptions<Record<string, AnyCollection>>["index"]>;
type Row = Awaited<ReturnType<Reader["readContent"]>>[number];

function row(slug: string, title: string): Row {
  return {
    branchId: "main",
    collection: "docs",
    slug,
    data: { title },
    body: `# ${title}`,
    contentHash: `sha256:${slug}`,
    sourcePath: `docs/${slug}.mdx`,
    deleted: false,
    updatedAt: new Date("2026-08-30T00:00:00.000Z"),
    search: null,
  };
}

const ROWS = [row("intro", "Intro"), row("advanced", "Advanced")];

const index: Reader = {
  async readContent(options) {
    return options.slug === undefined
      ? ROWS
      : ROWS.filter((candidate) => candidate.slug === options.slug);
  },
  async searchContent() {
    return [{ row: ROWS[0], rank: 0.9, snippet: "<b>Intro</b>" }];
  },
  async close() {},
};

/** The handler a `graft serve` mounts, wired straight to fetch. */
function servedGraft() {
  const handler = createContentApiHandler({ collections: ["docs"], branch: "main", index });
  return createGraft({
    endpoint: "http://cms.test/api/content/v1",
    collections: { docs },
    fetch: async (input, init) => handler(new Request(input, init)),
  });
}

describe("createGraft type inference", () => {
  it("getDocument/listContent/searchContent keep the exact document type", () => {
    const graft = createGraft({ index: {} as never, collections: { docs } });
    expectTypeOf(graft.getDocument<"docs">).returns.resolves.toEqualTypeOf<Document<
      typeof docs
    > | null>();
    expectTypeOf(graft.listContent<"docs">).returns.resolves.toEqualTypeOf<
      Document<typeof docs>[]
    >();
    expectTypeOf(graft.searchContent<"docs">).returns.resolves.toEqualTypeOf<
      SearchHit<typeof docs>[]
    >();
    // Unknown collection names are compile errors, not runtime surprises.
    expectTypeOf(graft.getDocument).parameter(0).toEqualTypeOf<"docs">();
  });

  it("keeps the same inference when the data arrives over HTTP", () => {
    // The whole design claim: types come from the collections import, not from
    // the response, so an endpoint-backed handle is typed identically to a
    // reader-backed one.
    const graft = servedGraft();
    expectTypeOf(graft.getDocument<"docs">).returns.resolves.toEqualTypeOf<Document<
      typeof docs
    > | null>();
    expectTypeOf(graft.searchContent<"docs">).returns.resolves.toEqualTypeOf<
      SearchHit<typeof docs>[]
    >();
  });
});

describe("createGraft configuration", () => {
  it("refuses a handle with nowhere to read from", () => {
    expect(() => createGraft({ collections: { docs } })).toThrowError(/pass `endpoint` or `index`/);
  });

  it("refuses branch alongside endpoint, which the wire would have dropped", () => {
    // The content API pins its branch server-side and rejects a branch query
    // param, so the reader never sends one. Left unchecked, this option would
    // read main while the caller believed they were reading a preview.
    expect(() =>
      createGraft({
        endpoint: "http://cms.test/api/content/v1",
        branch: "preview/redesign",
        collections: { docs },
      }),
    ).toThrowError(/cannot be combined with `endpoint`/);
  });

  it("refuses a per-read branch on an endpoint-backed handle", async () => {
    // The constructor check above only covers the handle. A branch passed to an
    // individual read reaches the same dead end — the reader never sends it and
    // the server would refuse it — so it has to fail here too, not resolve to
    // main.
    const graft = servedGraft();
    await expect(
      graft.getDocument("docs", "intro", { branch: "preview/redesign" }),
    ).rejects.toThrow(/`branch` cannot be passed to a read/);
    await expect(graft.listContent("docs", { branch: "preview/redesign" })).rejects.toThrow(
      /`branch` cannot be passed to a read/,
    );
    await expect(
      graft.searchContent("docs", "intro", { branch: "preview/redesign" }),
    ).rejects.toThrow(/`branch` cannot be passed to a read/);
  });

  it("refuses a branch passed through graft.client, which skips the helpers' guard", async () => {
    const graft = servedGraft();
    // "main" too: core/client fills it in for a read with no branch, so only the
    // handle can tell it was asked for, and a preview endpoint would answer it.
    for (const branch of ["preview/redesign", "main"]) {
      await expect(graft.client.getDocument("docs", "intro", { branch })).rejects.toMatchObject({
        code: "CONFIG_INVALID",
      });
      await expect(graft.client.listDocuments("docs", { branch })).rejects.toMatchObject({
        code: "CONFIG_INVALID",
      });
      await expect(graft.client.searchDocuments("docs", "intro", { branch })).rejects.toMatchObject(
        { code: "CONFIG_INVALID" },
      );
    }
    expect(await graft.client.getDocument("docs", "intro")).not.toBeNull();
  });

  it("builds with a same-origin endpoint where there is no page, failing only a read", async () => {
    // During server rendering a module that calls createGraft is imported with
    // no `location`. Building the reader eagerly threw right there.
    const graft = createGraft({ endpoint: "/api/content/v1", collections: { docs } });
    await expect(graft.getDocument("docs", "intro")).rejects.toMatchObject({
      code: "CONFIG_INVALID",
    });
  });

  it("refuses endpoint and index together, rather than ignoring one", () => {
    expect(() =>
      createGraft({ endpoint: "http://cms.test/api/content/v1", index, collections: { docs } }),
    ).toThrowError(
      expect.objectContaining({
        code: "CONFIG_INVALID",
        message: expect.stringMatching(/cannot both be set/),
      }),
    );
  });

  it("still allows a per-read branch when the handle owns its own index", async () => {
    // An index-backed handle is not pinned by a server, so the guard must not
    // fire there — otherwise it would break the one configuration where a
    // branch is meaningful.
    const graft = createGraft({ index, collections: { docs } });
    await expect(graft.listContent("docs", { branch: "main" })).resolves.toBeInstanceOf(Array);
  });
});

describe("reads over the content API", () => {
  it("gets one document, typed and re-validated against the schema", async () => {
    const doc = await servedGraft().getDocument("docs", "intro");

    expect(doc?.slug).toBe("intro");
    expect(doc?.data.title).toBe("Intro");
    expect(doc?.body).toBe("# Intro");
    expect(doc?.sourcePath).toBe("docs/intro.mdx");
    // Serialized as a string on the wire and parsed back on arrival.
    expect(doc?.updatedAt).toBeInstanceOf(Date);
  });

  it("returns null for a slug the collection does not have", async () => {
    expect(await servedGraft().getDocument("docs", "missing")).toBeNull();
  });

  it("lists a collection", async () => {
    const all = await servedGraft().listContent("docs");

    expect(all.map((doc) => doc.slug)).toEqual(["intro", "advanced"]);
  });

  it("searches, keeping the rank and the highlighted snippet", async () => {
    const hits = await servedGraft().searchContent("docs", "intro");

    expect(hits).toHaveLength(1);
    expect(hits[0].rank).toBe(0.9);
    expect(hits[0].snippet).toBe("<b>Intro</b>");
  });

  it.each(["", "   "])("answers a blank query (%j) with [] and no request", async (query) => {
    // The server refuses a blank query as an input error. The handle answers
    // it instead, so a search box that starts empty never sees that error.
    const requests: string[] = [];
    const handler = createContentApiHandler({ collections: ["docs"], branch: "main", index });
    const graft = createGraft({
      endpoint: "http://cms.test/api/content/v1",
      collections: { docs },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        requests.push(request.url);
        return handler(request);
      },
    });

    expect(await graft.searchContent("docs", query)).toEqual([]);
    expect(requests).toEqual([]);

    // The same handle still sends a real query.
    await graft.searchContent("docs", "intro");
    expect(requests).toHaveLength(1);
  });

  it("surfaces the server's GraftError rather than an HTTP status", async () => {
    // The endpoint publishes one set of collections; asking for another is the
    // server's error to explain, and it has to survive the trip back.
    const other = defineCollection({ name: "posts", fields: { title: field.string() } });
    const handler = createContentApiHandler({ collections: ["docs"], branch: "main", index });
    const graft = createGraft({
      endpoint: "http://cms.test/api/content/v1",
      collections: { posts: other },
      fetch: async (input, init) => handler(new Request(input, init)),
    });

    await expect(graft.listContent("posts")).rejects.toMatchObject({
      code: "COLLECTION_NOT_FOUND",
    });
  });
});

describe("getDocument and its deprecated alias getContent", () => {
  /** servedGraft, recording each request that reaches the content API. */
  function countingGraft() {
    const handler = createContentApiHandler({ collections: ["docs"], branch: "main", index });
    const requests: string[] = [];
    const graft = createGraft({
      endpoint: "http://cms.test/api/content/v1",
      collections: { docs },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        requests.push(`${url.pathname}${url.search}`);
        return handler(request);
      },
    });
    return { graft, requests };
  }

  it("getContent answers exactly what getDocument does, with the same type", async () => {
    const { graft } = countingGraft();
    expectTypeOf(graft.getContent).toEqualTypeOf(graft.getDocument);
    const viaDocument = await graft.getDocument("docs", "intro");
    const viaContent = await graft.getContent("docs", "intro");
    expect(viaDocument?.data.title).toBe("Intro");
    expect(viaContent).toEqual(viaDocument);
  });

  it("makes one request per call, leaving caching to the app's data library", async () => {
    const { graft, requests } = countingGraft();
    await graft.getDocument("docs", "intro");
    await graft.getDocument("docs", "intro");
    const read = "/api/content/v1/documents?collection=docs&slug=intro&limit=1";
    expect(requests).toEqual([read, read]);
  });
});
