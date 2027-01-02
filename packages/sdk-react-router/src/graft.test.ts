/**
 * Unit: the type-inference pins (the no-codegen contract must survive this
 * adapter exactly as it does sdk-next's — asserted on types, invoking would
 * hit the fake db) and the graftRoute mount (a real Request round-trips
 * through the structural loader/action args shape).
 */
import { defineCollection, field } from "@usegraft/core";
import type { ClientOptions, Document, SearchHit } from "@usegraft/core/client";
import type { MdxPropValue, MdxTree, MdxTrust } from "@usegraft/core/mdx/prepare";
import { describe, expect, expectTypeOf, it } from "vitest";
import { createGraft } from "./graft";
import { graftRoute } from "./routes";

describe("createGraft type inference", () => {
  const pages = defineCollection({
    name: "pages",
    fields: { title: field.string(), order: field.number({ optional: true }) },
  });

  it("getDocument/listContent/searchContent keep the exact document type", () => {
    const graft = createGraft({ db: {} as never, collections: { pages } });
    expectTypeOf(graft.getDocument<"pages">).returns.resolves.toEqualTypeOf<Document<
      typeof pages
    > | null>();
    expectTypeOf(graft.listContent<"pages">).returns.resolves.toEqualTypeOf<
      Document<typeof pages>[]
    >();
    expectTypeOf(graft.searchContent<"pages">).returns.resolves.toEqualTypeOf<
      SearchHit<typeof pages>[]
    >();
    // Unknown collection names are compile errors, not runtime surprises.
    expectTypeOf(graft.getDocument).parameter(0).toEqualTypeOf<"pages">();
  });

  it("keeps the same inference when reading a static index instead of a database", () => {
    // Zero-service projects pass a ContentIndexReader; the typed surface and
    // the no-codegen contract must not depend on which index is behind it.
    const graft = createGraft({ index: {} as never, collections: { pages } });
    expectTypeOf(graft.getDocument<"pages">).returns.resolves.toEqualTypeOf<Document<
      typeof pages
    > | null>();
    expectTypeOf(graft.searchContent<"pages">).returns.resolves.toEqualTypeOf<
      SearchHit<typeof pages>[]
    >();
  });
});

describe("graftRoute", () => {
  it("hands the args' request to the Graft handler and returns its response", async () => {
    const route = graftRoute(async (request) =>
      Response.json({ method: request.method, path: new URL(request.url).pathname }),
    );
    const response = await route({
      request: new Request("http://site.test/api/fn/pageStats", { method: "POST" }),
    });
    expect(await response.json()).toEqual({ method: "POST", path: "/api/fn/pageStats" });
  });

  it("takes the whole args object React Router passes, not just a request", async () => {
    // The mount is typed structurally, so LoaderFunctionArgs — which carries
    // params and context as well — has to satisfy it without a cast. Built as
    // a typed value rather than inline: a fresh object literal would be
    // rejected for the extra properties and prove nothing about the real call.
    interface LoaderArgs {
      request: Request;
      params: Record<string, string | undefined>;
      context: Record<string, unknown>;
    }
    const args: LoaderArgs = {
      request: new Request("http://site.test/api/fn/pageStats"),
      params: { name: "pageStats" },
      context: {},
    };

    const route = graftRoute(async (request) => new Response(request.method));

    expect(await (await route(args)).text()).toBe("GET");
  });
});

describe("getDocument and its deprecated alias getContent", () => {
  const pages = defineCollection({ name: "pages", fields: { title: field.string() } });

  /** A static index that answers one page and records every read it serves. */
  function countingIndex() {
    const reads: string[] = [];
    const index: NonNullable<ClientOptions<{ pages: typeof pages }>["index"]> = {
      async readContent(options) {
        reads.push(`${options.branch ?? "main"}/${options.collection}/${options.slug ?? "*"}`);
        return [
          {
            branchId: options.branch ?? "main",
            collection: "pages",
            slug: "home",
            data: { title: `Home on ${options.branch ?? "main"}` },
            body: "# Home",
            contentHash: "sha256:home",
            sourcePath: "pages/home.mdx",
            deleted: false,
            updatedAt: new Date("2026-12-01T00:00:00.000Z"),
            search: null,
          },
        ];
      },
      async searchContent() {
        return [];
      },
      async close() {},
    };
    return { index, reads };
  }

  it("getContent answers exactly what getDocument does, with the same type", async () => {
    const { index } = countingIndex();
    const graft = createGraft({ index, collections: { pages } });
    expectTypeOf(graft.getContent).toEqualTypeOf(graft.getDocument);

    const viaDocument = await graft.getDocument("pages", "home");
    const viaContent = await graft.getContent("pages", "home");
    expect(viaDocument?.data.title).toBe("Home on main");
    expect(viaContent).toEqual(viaDocument);
  });

  it("reads the index on every call, so a later read never sees stale content", async () => {
    // This framework gives the handle no request scope, so there is nothing
    // to dedupe within: a memo here would cache across requests.
    const { index, reads } = countingIndex();
    const graft = createGraft({ index, collections: { pages } });
    await graft.getDocument("pages", "home");
    await graft.getDocument("pages", "home");
    expect(reads).toEqual(["main/pages/home", "main/pages/home"]);
  });
});

describe("createGraft prepareMdx", () => {
  const pages = defineCollection({ name: "pages", fields: { title: field.string() } });
  // SAFETY: prepareMdx never reads the index.
  const make = (mdxTrust?: MdxTrust) =>
    createGraft({ index: {} as never, collections: { pages }, mdxTrust });
  const source = "[bad](javascript:alert(1))";
  /** The href of the one link in a one-paragraph body, or undefined when it was dropped. */
  const href = (tree: MdxTree): MdxPropValue | undefined => {
    const [paragraph] = tree;
    const link = paragraph?.type === "element" ? paragraph.children[0] : undefined;
    return link?.type === "element" ? link.props.href : undefined;
  };

  it("drops a script URL by default", () => {
    const graft = make();
    expect(href(graft.prepareMdx(source))).toBeUndefined();
  });

  it('keeps it when the instance is created with mdxTrust: "full"', () => {
    const graft = make("full");
    expect(href(graft.prepareMdx(source))).toBe("javascript:alert(1)");
  });

  it("lets an explicit trust on the call win over the instance", () => {
    const full = make("full");
    expect(href(full.prepareMdx(source, { trust: "restricted" }))).toBeUndefined();
    const restricted = make();
    expect(href(restricted.prepareMdx(source, { trust: "full" }))).toBe("javascript:alert(1)");
  });
});
