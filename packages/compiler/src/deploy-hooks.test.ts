import { describe, expect, it, vi } from "vitest";
import type { Database, DeployHookRow } from "@usegraft/db";
import { deployHookHostProblem, isInternalAddress, sendDeployHook } from "./deploy-hooks";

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
  const hook = (url: string): DeployHookRow =>
    ({ id: "h1", name: "Rebuild", url, secret: "s3cret" }) as DeployHookRow;

  it("does not call a hook whose host is internal, and says why", async () => {
    const fetch = vi.fn();
    const result = await sendDeployHook(
      {} as Database,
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
      {} as Database,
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
      {} as Database,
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
});
