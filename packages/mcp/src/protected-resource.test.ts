/**
 * The metadata document, where it is served, and the challenge a 401 carries,
 * read back through the MCP SDK's own client code: if a real client cannot
 * find the authorization server from what Graft serves, these fail.
 */
import { GraftError } from "@usegraft/core/contracts";
import {
  discoverOAuthProtectedResourceMetadata,
  extractWWWAuthenticateParams,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { checkResourceAllowed } from "@modelcontextprotocol/sdk/shared/auth-utils.js";
import { describe, expect, it } from "vitest";
import {
  bearerChallenge,
  createProtectedResourceMetadataHandler,
  defineProtectedResource,
  type ProtectedResourceOptions,
  type ProtectedResourceSource,
} from "./protected-resource";

const OPTIONS: ProtectedResourceOptions = {
  resource: "https://cms.example.com/api/mcp",
  authorizationServers: ["https://auth.example.com"],
};

function refusal(options: ProtectedResourceOptions, source?: ProtectedResourceSource): GraftError {
  try {
    defineProtectedResource(options, source);
  } catch (error) {
    if (error instanceof GraftError) return error;
    throw error;
  }
  throw new Error("expected defineProtectedResource to refuse the options");
}

describe("defineProtectedResource", () => {
  it("describes the endpoint, its authorization servers and the scopes to ask for", () => {
    const resource = defineProtectedResource(OPTIONS);
    expect(resource.metadata).toEqual({
      resource: "https://cms.example.com/api/mcp",
      authorization_servers: ["https://auth.example.com"],
      scopes_supported: ["content:write"],
      bearer_methods_supported: ["header"],
    });
    expect(resource.metadataUrl).toBe(
      "https://cms.example.com/.well-known/oauth-protected-resource/api/mcp",
    );
    expect(resource.metadataPaths).toEqual([
      "/.well-known/oauth-protected-resource/api/mcp",
      "/.well-known/oauth-protected-resource",
    ]);
  });

  it("publishes the canonical URL: lowercase host, no trailing slash", () => {
    const resource = defineProtectedResource({
      ...OPTIONS,
      resource: "HTTPS://CMS.Example.com/api/mcp/",
    });
    expect(resource.resource).toBe("https://cms.example.com/api/mcp");
    expect(resource.metadataUrl).toBe(
      "https://cms.example.com/.well-known/oauth-protected-resource/api/mcp",
    );
  });

  it("serves one path when the resource is a bare origin", () => {
    const resource = defineProtectedResource({ ...OPTIONS, resource: "https://mcp.example.com" });
    expect(resource.resource).toBe("https://mcp.example.com");
    expect(resource.metadataPaths).toEqual(["/.well-known/oauth-protected-resource"]);
  });

  it("takes custom scopes and a name, and leaves scopes out when there are none", () => {
    expect(
      defineProtectedResource({
        ...OPTIONS,
        scopesSupported: ["content:write", "content:publish"],
        resourceName: "Acme CMS",
      }).metadata,
    ).toMatchObject({
      scopes_supported: ["content:write", "content:publish"],
      resource_name: "Acme CMS",
    });
    expect(
      defineProtectedResource({ ...OPTIONS, scopesSupported: [] }).metadata,
    ).not.toHaveProperty("scopes_supported");
  });

  it("accepts http only on this machine, for local testing", () => {
    expect(
      defineProtectedResource({
        resource: "http://localhost:3903/api/mcp",
        authorizationServers: ["http://127.0.0.1:9000"],
      }).resource,
    ).toBe("http://localhost:3903/api/mcp");
  });

  it.each([
    ["http off loopback", { resource: "http://cms.example.com/api/mcp" }, "resource"],
    ["no scheme", { resource: "cms.example.com/api/mcp" }, "resource"],
    ["a fragment", { resource: "https://cms.example.com/api/mcp#top" }, "resource"],
    ["a query string", { resource: "https://cms.example.com/api/mcp?x=1" }, "resource"],
    ["a password", { resource: "https://u:p@cms.example.com/api/mcp" }, "resource"],
    ["no authorization server", { authorizationServers: [] }, "authorizationServers"],
    [
      "an http authorization server off loopback",
      { authorizationServers: ["http://auth.example.com"] },
      "authorizationServers",
    ],
    ["a scope with a space", { scopesSupported: ["content write"] }, "scopesSupported"],
    ["a scope with a quote", { scopesSupported: ['content"write'] }, "scopesSupported"],
  ] as const)("refuses %s with CONFIG_INVALID and a fix", (_label, override, option) => {
    const error = refusal({ ...OPTIONS, ...override });
    expect(error.code).toBe("CONFIG_INVALID");
    expect(error.message).toContain(`protectedResource.${option}`);
    expect(error.fix).toBeTruthy();
    expect(error.details).toMatchObject({ option });
  });

  it("names the setting the way the user wrote it", () => {
    const error = refusal(
      { ...OPTIONS, authorizationServers: [] },
      { code: "INPUT_VALIDATION_FAILED", names: { authorizationServers: "GRAFT_TRUSTED_ISSUERS" } },
    );
    expect(error.code).toBe("INPUT_VALIDATION_FAILED");
    expect(error.message).toMatch(/^GRAFT_TRUSTED_ISSUERS is \[\]/);
    expect(error.fix).toContain("Set GRAFT_TRUSTED_ISSUERS");
  });
});

describe("createProtectedResourceMetadataHandler", () => {
  const handler = createProtectedResourceMetadataHandler(OPTIONS);

  it("serves the document as JSON that any origin can read", async () => {
    const response = await handler(
      new Request("https://cms.example.com/.well-known/oauth-protected-resource/api/mcp"),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toEqual(defineProtectedResource(OPTIONS).metadata);
  });

  it("answers a CORS preflight and refuses writes", async () => {
    const url = "https://cms.example.com/.well-known/oauth-protected-resource";
    const preflight = await handler(new Request(url, { method: "OPTIONS" }));
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toBe("mcp-protocol-version");
    const post = await handler(new Request(url, { method: "POST" }));
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
  });

  it("is found by the MCP SDK's discovery, at both paths, and names the resource to ask for", async () => {
    const { metadataPaths } = defineProtectedResource(OPTIONS);
    for (const served of [[metadataPaths[0]], [metadataPaths[1]]]) {
      const fetchFn: typeof fetch = async (input) => {
        const { pathname } = new URL(input instanceof Request ? input.url : String(input));
        return served.includes(pathname)
          ? handler(new Request(String(input)))
          : new Response("not found", { status: 404 });
      };
      const serverUrl = new URL("https://cms.example.com/api/mcp");
      const metadata = await discoverOAuthProtectedResourceMetadata(serverUrl, undefined, fetchFn);
      expect(metadata.authorization_servers).toEqual(["https://auth.example.com"]);
      // The client sends this as `resource` when it asks for a token, once it
      // has checked that it covers the URL it connected to.
      expect(metadata.resource).toBe("https://cms.example.com/api/mcp");
      expect(
        checkResourceAllowed({
          requestedResource: serverUrl,
          configuredResource: metadata.resource,
        }),
      ).toBe(true);
    }
  });
});

describe("bearerChallenge", () => {
  it("points a caller with no token at the metadata document", () => {
    expect(bearerChallenge(OPTIONS)).toBe(
      'Bearer resource_metadata="https://cms.example.com/.well-known/oauth-protected-resource/api/mcp", scope="content:write"',
    );
  });

  it("says invalid_token when the token sent was refused", () => {
    expect(bearerChallenge(OPTIONS, "invalid_token")).toBe(
      'Bearer error="invalid_token", error_description="The access token is invalid, expired, or not meant for this server", resource_metadata="https://cms.example.com/.well-known/oauth-protected-resource/api/mcp", scope="content:write"',
    );
  });

  it("parses with the MCP SDK's client", () => {
    const params = extractWWWAuthenticateParams(
      new Response(null, {
        status: 401,
        headers: { "www-authenticate": bearerChallenge(OPTIONS, "invalid_token") },
      }),
    );
    expect(params.resourceMetadataUrl?.href).toBe(
      "https://cms.example.com/.well-known/oauth-protected-resource/api/mcp",
    );
    expect(params.scope).toBe("content:write");
    expect(params.error).toBe("invalid_token");
  });
});
