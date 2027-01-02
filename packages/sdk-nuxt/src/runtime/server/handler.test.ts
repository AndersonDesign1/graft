import { GraftError } from "@usegraft/core/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { actorOptions } from "./actor";
import { lazyHandler } from "./handler";

const request = () => new Request("http://site.test/api/fn/x", { method: "POST" });

describe("lazyHandler", () => {
  it("builds once and reuses the handler", async () => {
    const build = vi.fn(async () => async () => new Response("ok"));
    const handler = lazyHandler(build);

    expect(await (await handler(request())).text()).toBe("ok");
    expect(await (await handler(request())).text()).toBe("ok");
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("answers a configuration failure as 503 with a code and no detail, then retries the build", async () => {
    let configured = false;
    const handler = lazyHandler(async () => {
      if (!configured) {
        throw new GraftError({
          code: "STATIC_INDEX_NOT_FOUND",
          message: "Static index not found at /srv/app/.graft/index.json.",
          fix: "Run graft compile in /srv/app.",
          details: { path: "/srv/app/.graft/index.json" },
        });
      }
      return async () => new Response("ok");
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const refused = await handler(request());
    expect(refused.status).toBe(503);
    const text = await refused.text();
    expect(JSON.parse(text)).toMatchObject({ error: "STATIC_INDEX_NOT_FOUND" });
    expect(text).not.toContain("/srv/app");
    expect(logged.mock.calls[0]?.[1]).toMatchObject({
      message: "Static index not found at /srv/app/.graft/index.json.",
    });
    logged.mockRestore();

    configured = true;
    expect(await (await handler(request())).text()).toBe("ok");
  });

  it("lets an unexpected failure through instead of dressing it up as configuration", async () => {
    const handler = lazyHandler(async () => {
      throw new TypeError("bug");
    });
    await expect(handler(request())).rejects.toThrow("bug");
  });
});

describe("actorOptions", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("checks a numeric audience, which Nuxt hands over as a number", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(
      actorOptions({
        trustedIssuers: "https://a.test",
        trustedAudience: 123456,
      }),
    ).toEqual({
      issuers: [{ issuer: "https://a.test", actorKind: "agent", audience: ["123456"] }],
      devTokens: undefined,
    });
  });

  it("refuses trusted issuers with no audience when the routes build their resolver", () => {
    // The Nuxt module builds its resolver on the first request, so that is
    // where the refusal lands.
    expect(() => actorOptions({ trustedIssuers: "https://a.test" })).toThrow(
      expect.objectContaining({ code: "CONFIG_INVALID" }),
    );
  });

  it("splits trusted issuers on commas and spaces", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(
      actorOptions({
        trustedIssuers: "https://a.test, https://b.test  https://c.test",
        trustedAudience: "api",
      }),
    ).toEqual({
      issuers: [
        { issuer: "https://a.test", actorKind: "agent", audience: ["api"] },
        { issuer: "https://b.test", actorKind: "agent", audience: ["api"] },
        { issuer: "https://c.test", actorKind: "agent", audience: ["api"] },
      ],
      devTokens: undefined,
    });
  });

  it("accepts the dev token in development only, and never an empty one", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(actorOptions({ devToken: "secret" }).devTokens).toEqual({
      secret: { kind: "human", id: "owner", scopes: ["content:write"] },
    });
    expect(actorOptions({ devToken: "" }).devTokens).toBeUndefined();

    vi.stubEnv("NODE_ENV", "production");
    expect(actorOptions({ devToken: "secret" }).devTokens).toBeUndefined();
    vi.stubEnv("NODE_ENV", "");
    expect(actorOptions({ devToken: "secret" }).devTokens).toBeUndefined();
  });

  it("gives the dev token the scopes NUXT_GRAFT_DEV_SCOPES lists, as graft serve does", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(
      actorOptions({ devToken: "secret", devScopes: "content:write, billing:refund" }).devTokens,
    ).toEqual({
      secret: { kind: "human", id: "owner", scopes: ["content:write", "billing:refund"] },
    });
  });
});
