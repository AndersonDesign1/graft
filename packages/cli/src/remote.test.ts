/**
 * Working with a hosted site: which site a command talks to, where its token
 * is kept, and `graft api`, against a stand-in site on this machine.
 */
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "./cli";
import { apiCommand, apiPath, buildFields, typedValue, type ApiOptions } from "./commands/api";
import { readHosts, redactToken, resolveTarget, writeHosts } from "./remote/hosts";

const TOKEN = "graft_at_test-token-value";

interface Seen {
  method: string;
  url: string;
  authorization: string | undefined;
  body: string;
}

let server: Server;
let origin: string;
let seen: Seen[];
let dir: string;
let logs: string[];
let errors: string[];

function body(request: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = "";
    request.on("data", (chunk) => (text += String(chunk)));
    request.on("end", () => resolve(text));
  });
}

beforeAll(async () => {
  // A stand-in for graft serve --studio: the Studio routes graft api and
  // graft login call, refusing any token but TOKEN.
  server = createServer(async (request, response) => {
    seen.push({
      method: request.method ?? "",
      url: request.url ?? "",
      authorization: request.headers.authorization,
      body: await body(request),
    });
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (request.headers.authorization !== `Bearer ${TOKEN}`) {
      return json(401, { error: "UNAUTHORIZED", message: "Who are you?", fix: "Send a token." });
    }
    const url = new URL(request.url ?? "/", "http://stub");
    if (url.pathname === "/api/studio/v1/workspace") {
      return json(200, { storage: "files", user: { id: "token:ci", scopes: ["studio:read"] } });
    }
    if (url.pathname === "/api/studio/v1/loop") return json(200, { items: [], nextCursor: "same" });
    if (url.pathname === "/api/studio/v1/entries") {
      const cursor = url.searchParams.get("cursor");
      return json(200, cursor ? { items: [2] } : { items: [1], nextCursor: "page-2" });
    }
    if (url.pathname === "/api/studio/v1/assets" && request.method === "DELETE") {
      return json(200, { deleted: true });
    }
    if (url.pathname === "/api/studio/v1/entry" && request.method === "PUT")
      return json(200, { ok: true });
    return json(404, { error: "ROUTE_NOT_FOUND", message: `Nothing at ${url.pathname}.` });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  seen = [];
  logs = [];
  errors = [];
  dir = mkdtempSync(join(tmpdir(), "graft-remote-"));
  vi.stubEnv("XDG_CONFIG_HOME", dir);
  vi.stubEnv("GRAFT_URL", "");
  vi.stubEnv("GRAFT_TOKEN", "");
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.join(" "));
  });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errors.push(args.join(" "));
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const file = () => join(dir, "graft", "hosts.json");

function saveLogin(at: string = origin): void {
  writeHosts(
    {
      version: 1,
      default: at,
      hosts: { [at]: { token: TOKEN, savedAt: "2026-10-24T00:00:00.000Z" } },
    },
    file(),
  );
}

describe("resolveTarget", () => {
  it.each([
    [{ remote: false, local: false }, {}, "local"],
    [
      { remote: false, local: true },
      { GRAFT_URL: "https://cms.example.com", GRAFT_TOKEN: "t" },
      "local",
    ],
    [
      { remote: false, local: false },
      { GRAFT_URL: "https://cms.example.com", GRAFT_TOKEN: "t" },
      "https://cms.example.com",
    ],
    [
      { remote: true, local: false },
      { GRAFT_URL: "https://cms.example.com/studio", GRAFT_TOKEN: "t" },
      "https://cms.example.com",
    ],
  ])("%j with %j talks to %s", (choice, env, expected) => {
    const target = resolveTarget(choice, env, file());
    expect(target.kind === "local" ? "local" : target.origin).toBe(expected);
  });

  it("uses the site graft login saved for --remote", () => {
    saveLogin("https://saved.example.com");
    expect(resolveTarget({ remote: true, local: false }, {}, file())).toEqual({
      kind: "remote",
      origin: "https://saved.example.com",
      token: TOKEN,
      source: "graft login",
    });
  });

  it("keeps GRAFT_TOKEN for the site GRAFT_URL names", () => {
    saveLogin("https://saved.example.com");
    const target = resolveTarget(
      { remote: true, local: false },
      { GRAFT_TOKEN: "other-site" },
      file(),
    );
    expect(target).toMatchObject({ origin: "https://saved.example.com", token: TOKEN });
    const named = resolveTarget(
      { remote: true, local: false },
      { GRAFT_URL: "https://cms.example.com", GRAFT_TOKEN: "other-site" },
      file(),
    );
    expect(named).toMatchObject({ origin: "https://cms.example.com", token: "other-site" });
  });

  it("refuses plain http to anything but this machine", () => {
    expect(() =>
      resolveTarget(
        { remote: true, local: false },
        { GRAFT_URL: "http://cms.example.com", GRAFT_TOKEN: "t" },
        file(),
      ),
    ).toThrow(/plain http/);
  });

  it("says how to log in when there is no site", () => {
    expect(() => resolveTarget({ remote: true, local: false }, {}, file())).toThrow(
      expect.objectContaining({
        code: "ENV_VAR_MISSING",
        fix: expect.stringContaining("graft login"),
      }),
    );
  });
});

describe("the logins file", () => {
  it("is written for its owner alone", () => {
    saveLogin();
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "graft")).mode & 0o777).toBe(0o700);
    expect(readHosts(file()).hosts[origin]?.token).toBe(TOKEN);
  });

  it("shows a token by its start only", () => {
    expect(redactToken(TOKEN)).toBe("graft_at_test…");
  });
});

describe("graft login", () => {
  it("checks the token with the site and saves it", async () => {
    // Not a terminal under the test runner, so login reads the piped token.
    const stdin = vi
      .spyOn(process.stdin, Symbol.asyncIterator)
      .mockImplementation(async function* () {
        yield Buffer.from(`${TOKEN}\n`);
      });
    expect(await run(["login", origin, "--with-token"])).toBe(0);
    stdin.mockRestore();
    expect(logs[0]).toBe(`Logged in to ${origin} as token:ci (studio:read).`);
    expect(seen.map((request) => request.url)).toEqual(["/api/studio/v1/workspace"]);
    expect(JSON.parse(readFileSync(file(), "utf8")).default).toBe(origin);
  });

  it("saves nothing for a site that answers with something other than Studio", async () => {
    const page = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end("<!doctype html><title>Not Graft</title>");
    });
    await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
    const address = page.address();
    const at = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
    const stdin = vi
      .spyOn(process.stdin, Symbol.asyncIterator)
      .mockImplementation(async function* () {
        yield Buffer.from(TOKEN);
      });
    try {
      expect(await run(["login", at, "--with-token"])).toBe(1);
    } finally {
      stdin.mockRestore();
      await new Promise((resolve) => page.close(resolve));
    }
    expect(errors[0]).toBe(
      `error REMOTE_UNREACHABLE: ${at} answered Studio's workspace route, but not with Studio's answer.`,
    );
    expect(() => statSync(file())).toThrow();
  });
});

describe("graft api", () => {
  it("resolves paths under the Studio API and refuses everything else", () => {
    expect(apiPath("entries?collection=posts")).toBe("/api/studio/v1/entries?collection=posts");
    expect(apiPath("/api/fn/subscribe")).toBe("/api/fn/subscribe");
    for (const bad of [
      "https://evil.example/x",
      "//evil.example",
      "../secrets",
      "a/%2e%2e/b",
      "/api/mcp",
      "/api/other",
      // A URL drops the line breaks, leaving /api/mcp.
      "/api/studio/v1/.\n./.\n./mcp",
      "entries\t",
    ]) {
      expect(() => apiPath(bad)).toThrow();
    }
  });

  it("refuses field names that would reach the object's prototype", () => {
    for (const key of ["__proto__[message]", "data[constructor]", "prototype"]) {
      expect(() => buildFields([{ key, value: "changed" }])).toThrow(/cannot be a field/);
    }
    expect(Object.prototype).not.toHaveProperty("message");
  });

  it("stops --paginate with an error when the site repeats a cursor", async () => {
    saveLogin();
    expect(await run(["api", "loop", "--paginate"])).toBe(1);
    expect(seen).toHaveLength(2);
    expect(errors[0]).toBe(
      `error REMOTE_UNREACHABLE: ${origin} sent the cursor "same" twice, so --paginate stopped after 2 pages.`,
    );
  });

  it("refuses a header name a request cannot carry, as a usage error", async () => {
    saveLogin();
    expect(await run(["api", "workspace", "-H", "bad name: value"])).toBe(2);
    expect(seen).toEqual([]);
  });

  it("types -F values and nests bracketed keys", () => {
    expect([typedValue("true"), typedValue("null"), typedValue("12"), typedValue("12a")]).toEqual([
      true,
      null,
      12,
      "12a",
    ]);
    expect(
      buildFields([
        { key: "tags[]", value: "a" },
        { key: "tags[]", value: "b" },
        { key: "data[title]", value: "Hi" },
      ]),
    ).toEqual({ tags: ["a", "b"], data: { title: "Hi" } });
  });

  it("sends the saved token, follows nextCursor with --paginate, and prints each page", async () => {
    saveLogin();
    expect(await run(["api", "entries", "--paginate"])).toBe(0);
    expect(seen.map((request) => request.url)).toEqual([
      "/api/studio/v1/entries",
      "/api/studio/v1/entries?cursor=page-2",
    ]);
    expect(seen.every((request) => request.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(logs).toEqual(['{"items":[1],"nextCursor":"page-2"}', '{"items":[2]}']);
  });

  it("sends fields as a JSON body", async () => {
    saveLogin();
    expect(await run(["api", "-X", "PUT", "entry", "-f", "slug=home", "-F", "draft=true"])).toBe(0);
    expect(seen[0]).toMatchObject({ method: "PUT", body: '{"slug":"home","draft":true}' });
  });

  it("exits 4 when the site refuses the token, with its error on stderr", async () => {
    saveLogin();
    vi.stubEnv("GRAFT_URL", origin);
    vi.stubEnv("GRAFT_TOKEN", "graft_at_wrong");
    expect(await run(["api", "workspace"])).toBe(4);
    expect(errors[0]).toBe("error UNAUTHORIZED: Who are you?");
    expect(seen[0]?.authorization).toBe("Bearer graft_at_wrong");
  });

  it("will not DELETE without --yes where no one can be asked", async () => {
    saveLogin();
    // Not a terminal under the test runner, so there is no prompt to answer.
    expect(await run(["api", "-X", "DELETE", "assets"])).toBe(2);
    expect(errors[0]).toContain("needs --yes");
    expect(seen).toEqual([]);
  });

  it("prints every page as one array with --slurp", async () => {
    saveLogin();
    expect(await run(["api", "entries", "--paginate", "--slurp"])).toBe(0);
    expect(seen).toHaveLength(2);
    expect(logs).toEqual(['[{"items":[1],"nextCursor":"page-2"},{"items":[2]}]']);
  });

  it("refuses --slurp without --paginate", async () => {
    saveLogin();
    expect(await run(["api", "entries", "--slurp"])).toBe(2);
    expect(seen).toEqual([]);
  });

  describe("a DELETE on a terminal", () => {
    const options = (answer: boolean, asked: string[]): ApiOptions => ({
      origin,
      token: TOKEN,
      path: "assets",
      method: "DELETE",
      rawFields: [],
      typedFields: [],
      headers: [],
      input: undefined,
      include: false,
      paginate: false,
      slurp: false,
      yes: false,
      confirm: async (question) => {
        asked.push(question);
        return answer;
      },
    });

    it("asks first, and sends it on yes", async () => {
      const asked: string[] = [];
      await apiCommand(options(true, asked));
      expect(asked).toEqual([`Send DELETE /api/studio/v1/assets to ${origin}?`]);
      expect(seen.map((request) => request.method)).toEqual(["DELETE"]);
    });

    it("sends nothing on no", async () => {
      await expect(apiCommand(options(false, []))).rejects.toMatchObject({
        message: "DELETE not sent.",
      });
      expect(seen).toEqual([]);
    });
  });
});
