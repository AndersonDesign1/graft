import { describe, expect, it } from "vitest";
import { trustedIssuersFrom } from "./issuers";

const source = {
  code: "CONFIG_INVALID",
  variables: {
    audience: "GRAFT_TRUSTED_AUDIENCE",
    actorKind: "GRAFT_TRUSTED_ACTOR_KIND",
  },
} as const;

describe("trustedIssuersFrom", () => {
  it("refuses issuers with no audience, naming the variable that sets one", () => {
    expect(() => trustedIssuersFrom({ issuers: "https://id.example.com" }, source)).toThrow(
      expect.objectContaining({
        code: "CONFIG_INVALID",
        fix: expect.stringContaining("GRAFT_TRUSTED_AUDIENCE"),
      }),
    );
  });

  it("accepts issuers with no audience when the server's own resource is the audience", () => {
    expect(
      trustedIssuersFrom(
        {
          issuers: "https://id.example.com",
          resource: "https://x.test/api/mcp",
        },
        source,
      ),
    ).toEqual([
      {
        issuer: "https://id.example.com",
        actorKind: "agent",
        audience: ["https://x.test/api/mcp"],
      },
    ]);
  });

  it("accepts issuers once an audience is set", () => {
    expect(
      trustedIssuersFrom({ issuers: "https://id.example.com", audience: "api" }, source),
    ).toEqual([
      {
        issuer: "https://id.example.com",
        actorKind: "agent",
        audience: ["api"],
      },
    ]);
  });

  it("reads no issuers as nothing to trust, with or without an audience", () => {
    expect(trustedIssuersFrom({}, source)).toEqual([]);
    expect(trustedIssuersFrom({ audience: "api" }, source)).toEqual([]);
  });

  it("refuses a plain http issuer unless it is on this machine", () => {
    expect(() =>
      trustedIssuersFrom({ issuers: "http://id.example.com", audience: "api" }, source),
    ).toThrow(expect.objectContaining({ code: "CONFIG_INVALID" }));
    for (const local of ["http://localhost:3000", "http://127.0.0.1:8080/auth"]) {
      expect(trustedIssuersFrom({ issuers: local, audience: "api" }, source)).toHaveLength(1);
    }
  });

  it("refuses an audience setting that names nothing instead of reading it as unset", () => {
    expect(() =>
      trustedIssuersFrom({ issuers: "https://id.example.com", audience: " , " }, source),
    ).toThrow(
      expect.objectContaining({
        code: "CONFIG_INVALID",
        message: expect.stringContaining("names no audience"),
      }),
    );
  });

  it("refuses an actor kind other than agent or human", () => {
    expect(() =>
      trustedIssuersFrom(
        {
          issuers: "https://id.example.com",
          audience: "api",
          actorKind: "robot",
        },
        source,
      ),
    ).toThrow(
      expect.objectContaining({
        code: "CONFIG_INVALID",
        fix: expect.stringContaining("GRAFT_TRUSTED_ACTOR_KIND"),
      }),
    );
    expect(
      trustedIssuersFrom(
        {
          issuers: "https://id.example.com",
          audience: "api",
          actorKind: "human",
        },
        source,
      ),
    ).toEqual([
      {
        issuer: "https://id.example.com",
        actorKind: "human",
        audience: ["api"],
      },
    ]);
  });

  it("refuses an issuer that is not a URL", () => {
    expect(() =>
      trustedIssuersFrom({ issuers: "id.example.com", audience: "api" }, source),
    ).toThrow(expect.objectContaining({ code: "CONFIG_INVALID" }));
  });
});
