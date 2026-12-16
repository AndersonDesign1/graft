import http from "node:http";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Database, DeployHookRow } from "@usegraft/db";
import {
  type DeployHookEvent,
  deployHookHostProblem,
  isInternalAddress,
  sendDeployHook,
} from "./deploy-hooks";

// The empty database stand-in makes recording the result fail; delivery only warns.
vi.spyOn(console, "warn").mockImplementation(() => {});

const noLookup = async () => {
  throw new Error("the name resolver was called for a literal address");
};

describe("deployHookHostProblem", () => {
  it.each([
    "https://127.0.0.1/hook",
    "https://10.0.0.1/hook",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/hook",
    "https://[::ffff:127.0.0.1]/hook",
    "https://[::ffff:10.0.0.1]/hook",
    "https://[fd00::1]/hook",
    "https://[fe80::1]/hook",
    "https://100.64.0.1/hook",
    "https://172.16.0.1/hook",
    "https://192.168.1.1/hook",
    "https://0.0.0.0/hook",
    "https://[::]/hook",
  ])("refuses the literal address in %s", async (url) => {
    expect(await deployHookHostProblem(url, { lookup: noLookup })).toMatch(/private network/);
  });

  it("takes a public literal address", async () => {
    expect(
      await deployHookHostProblem("https://93.184.216.34/hook", {
        lookup: noLookup,
      }),
    ).toBeNull();
    expect(
      await deployHookHostProblem("https://[2606:4700::1111]/hook", {
        lookup: noLookup,
      }),
    ).toBeNull();
  });

  it("refuses a name when any address it resolves to is internal", async () => {
    const lookup = async () => [{ address: "93.184.216.34" }, { address: "10.1.2.3" }];
    expect(await deployHookHostProblem("https://hooks.example.com/x", { lookup })).toMatch(
      /private network/,
    );
  });

  it("takes a name that resolves only to public addresses", async () => {
    const lookup = async () => [{ address: "93.184.216.34" }, { address: "2606:4700::1111" }];
    expect(await deployHookHostProblem("https://hooks.example.com/x", { lookup })).toBeNull();
  });

  it("refuses a name that does not resolve", async () => {
    const lookup = async () => {
      throw new Error("ENOTFOUND");
    };
    expect(await deployHookHostProblem("https://nope.invalid/x", { lookup })).toMatch(/resolve/);
  });

  it("takes this machine only when asked to", async () => {
    const lookup = async () => [{ address: "127.0.0.1" }];
    expect(await deployHookHostProblem("http://localhost:3000/x", { lookup })).toMatch(/private/);
    expect(
      await deployHookHostProblem("http://localhost:3000/x", {
        lookup,
        allowLoopback: true,
      }),
    ).toBeNull();
    expect(
      await deployHookHostProblem("http://10.0.0.1:3000/x", {
        lookup,
        allowLoopback: true,
      }),
    ).toMatch(/private/);
  });
});

/** The port a server listening on a TCP address took. */
function portOf(server: { address(): AddressInfo | string | null }): number {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("not listening on TCP");
  return address.port;
}

describe("isInternalAddress", () => {
  it("reads IPv6 spellings of an IPv4 address", () => {
    expect(isInternalAddress("::ffff:7f00:1")).toBe(true);
    expect(isInternalAddress("0:0:0:0:0:ffff:a00:1")).toBe(true);
    expect(isInternalAddress("::ffff:808:808")).toBe(false);
    expect(isInternalAddress("2002:7f00:1::")).toBe(true);
  });

  it("reads a dotted IPv4 tail on an IPv6 address", () => {
    expect(isInternalAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isInternalAddress("::ffff:10.1.2.3")).toBe(true);
    expect(isInternalAddress("64:ff9b::192.168.0.1")).toBe(true);
    expect(isInternalAddress("::ffff:8.8.8.8")).toBe(false);
  });
});

describe("delivery", () => {
  // SAFETY: sendDeployHook only reads the database to record an outcome, and
  // these tests check the returned outcome, never the record.
  const noDatabase = {} as Database;
  const hook = (url: string): DeployHookRow =>
    ({ id: "h1", name: "Rebuild", url, secret: "s3cret" }) as DeployHookRow;

  it("does not call a hook whose host is internal, and says why", async () => {
    const fetch = vi.fn();
    const result = await sendDeployHook(
      noDatabase,
      hook("https://169.254.169.254/latest"),
      { event: "test", branch: "main", paths: [] },
      { fetch: fetch as never },
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: null,
      error: expect.stringMatching(/private network/),
    });
  });

  it("looks the name up again at delivery", async () => {
    const fetch = vi.fn();
    const result = await sendDeployHook(
      noDatabase,
      hook("https://hooks.example.com/x"),
      { event: "test", branch: "main", paths: [] },
      {
        fetch: fetch as never,
        lookup: async () => [{ address: "192.168.0.5" }],
      },
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(result.error).toMatch(/private network/);
  });

  it("calls a hook at a public address", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await sendDeployHook(
      noDatabase,
      hook("https://hooks.example.com/x"),
      { event: "test", branch: "main", paths: [] },
      {
        fetch: fetch as never,
        lookup: async () => [{ address: "93.184.216.34" }],
      },
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: 204, error: null });
  });

  const event: DeployHookEvent = { event: "test", branch: "main", paths: [] };

  it("connects to the address it checked, not to a second lookup", async () => {
    let lookups = 0;
    const lookup = async () =>
      lookups++ === 0 ? [{ address: "93.184.216.34" }] : [{ address: "10.0.0.5" }];
    const transport = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await sendDeployHook(noDatabase, hook("https://hooks.example.com/x"), event, {
      transport,
      lookup,
    });
    expect(lookups).toBe(1);
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        address: "93.184.216.34",
        url: new URL("https://hooks.example.com/x"),
      }),
    );
    expect(result).toMatchObject({ status: 204, error: null });
  });

  describe("against a local server", () => {
    const servers: http.Server[] = [];
    afterEach(() => {
      for (const server of servers.splice(0)) server.close();
    });
    const listen = async (
      handler: http.RequestListener,
    ): Promise<{ origin: string; hits: string[] }> => {
      const hits: string[] = [];
      const server = http.createServer((req, res) => {
        hits.push(`${req.method} ${req.url} host=${req.headers.host}`);
        handler(req, res);
      });
      servers.push(server);
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      return {
        origin: `http://127.0.0.1:${portOf(server)}`,
        hits,
      };
    };

    it("still fires a loopback hook when asked to take this machine", async () => {
      const { origin, hits } = await listen((req, res) => {
        expect(req.headers.authorization).toBe("Bearer s3cret");
        res.writeHead(200).end("ok");
      });
      const result = await sendDeployHook(noDatabase, hook(`${origin}/rebuild`), event, {
        allowLoopback: true,
      });
      expect(result).toMatchObject({ status: 200, error: null });
      expect(hits).toEqual([`POST /rebuild host=${origin.slice(7)}`]);
    });

    it("does not fire a loopback hook otherwise", async () => {
      const { origin, hits } = await listen((_req, res) => res.writeHead(200).end());
      const result = await sendDeployHook(noDatabase, hook(`${origin}/rebuild`), event);
      expect(hits).toEqual([]);
      expect(result.status).toBeNull();
    });

    it("takes a redirect as the hook's answer and does not follow it", async () => {
      const target = await listen((_req, res) => res.writeHead(200).end());
      const { origin } = await listen((_req, res) =>
        res.writeHead(302, { location: `${target.origin}/elsewhere` }).end(),
      );
      const result = await sendDeployHook(noDatabase, hook(`${origin}/rebuild`), event, {
        allowLoopback: true,
      });
      expect(result.status).toBe(302);
      expect(target.hits).toEqual([]);
    });

    it("records a status outside 200 to 599 as a failed call", async () => {
      const server = createNetServer((socket) => {
        socket.once("data", () => socket.end("HTTP/1.1 600 Odd\r\ncontent-length: 0\r\n\r\n"));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const port = portOf(server);
      try {
        const result = await sendDeployHook(
          noDatabase,
          hook(`http://127.0.0.1:${port}/rebuild`),
          event,
          { allowLoopback: true },
        );
        expect(result).toMatchObject({ status: null, error: expect.stringContaining("600") });
      } finally {
        server.close();
      }
    });
  });
});
