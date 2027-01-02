/**
 * The Nitro module without a database: what it refuses at build time, what it
 * mounts, and how long each kind of host keeps a connection. Real builds on
 * real hosts are compat/nitro/smoke.mjs.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { DbHandle } from "@usegraft/core/db";
import { defineCollection, field } from "@usegraft/core";
import { afterAll, describe, expect, it, vi } from "vitest";
import { graft, type NitroLike } from "./nitro";
import { hostForPreset } from "./nitro-hosts";
import { createGraftNitro, createLeasedPool } from "./nitro-runtime";

const scratch = fileURLToPath(new URL("../.test-tmp", import.meta.url));
mkdirSync(scratch, { recursive: true });
const root = mkdtempSync(join(scratch, "nitro-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function project(name: string, content: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(
    join(dir, "graft.config.ts"),
    `import { defineCollection, field } from "@usegraft/core";
${content}
export const collections = {
  posts: defineCollection({ name: "posts", description: "Posts.", fields: { title: field.string() } }),
};
`,
  );
  return dir;
}

const inDatabase = project("database", 'export const content = { source: "database" };');
const inGit = project("git", "");
const inBatches = project(
  "batch",
  'export const content = { source: "database", mirror: { mode: "batch" } };',
);

interface FakeNitro extends NitroLike {
  build(): void;
}

function nitroFor(options: Partial<NitroLike["options"]>, majorVersion = 3): FakeNitro {
  const beforeBuild: (() => void)[] = [];
  return {
    meta: { majorVersion },
    options: {
      rootDir: inDatabase,
      preset: "node-server",
      handlers: [],
      plugins: [],
      virtual: {},
      serverAssets: [],
      publicAssets: [],
      ...options,
    },
    scannedHandlers: [],
    routing: {},
    hooks: {
      hook: (_name, run) => {
        beforeBuild.push(run);
        return () => {};
      },
    },
    build: () => {
      for (const run of beforeBuild) run();
    },
  };
}

const routesOf = (nitro: NitroLike): (string | undefined)[] =>
  nitro.options.handlers.map((entry) => entry.route);

describe("graft() refuses what it cannot serve while the build runs", () => {
  it.each([
    ["Nitro 2", nitroFor({}, 2), "FRAMEWORK_VERSION_UNSUPPORTED"],
    ["a preset that builds files only", nitroFor({ static: true }), "CONFIG_INVALID"],
    ["Netlify Edge", nitroFor({ preset: "netlify_edge" }), "CONFIG_INVALID"],
    ["Stormkit", nitroFor({ preset: "stormkit" }), "CONFIG_INVALID"],
    ["content kept in git", nitroFor({ rootDir: inGit }), "CONFIG_INVALID"],
    [
      "a mirror on a timer, in a function",
      nitroFor({ rootDir: inBatches, preset: "aws-lambda" }),
      "CONFIG_INVALID",
    ],
  ])("%s", async (_name, nitro, code) => {
    await expect(graft().setup(nitro)).rejects.toMatchObject({ code });
  });

  it("a config path that is not there", async () => {
    await expect(
      graft({ config: "cms/graft.config.ts" }).setup(nitroFor({})),
    ).rejects.toMatchObject({ code: "CONFIG_NOT_FOUND" });
  });

  it("but runs a mirror on a timer where the process keeps running", async () => {
    const nitro = nitroFor({ rootDir: inBatches, preset: "bun" });
    await graft().setup(nitro);
    expect(routesOf(nitro)).toContain("/api/mcp");
    expect(nitro.options.plugins).toContain("#graft/plugin");
  });
});

describe("graft() mounts", () => {
  it("the routes of graft serve, and its 404 for the rest", async () => {
    const nitro = nitroFor({});
    await graft().setup(nitro);
    nitro.build();
    expect(routesOf(nitro)).toEqual([
      "/healthz",
      "/.well-known/oauth-protected-resource/**",
      "/api/mcp",
      "/api/fn/**",
      "/api/content/v1/**",
      "/**",
    ]);
  });

  it.each<[string, Partial<NitroLike["options"]>]>([
    ["a renderer", { renderer: { handler: "./pages.ts" } }],
    ["a server entry", { serverEntry: { handler: "./server.ts" } }],
    ["a catch-all route", { handlers: [{ route: "/**", handler: "./all.ts" }] }],
    ["server-rendered pages", { services: { ssr: {} } }],
  ])("nothing over an app's own pages: %s", async (_name, options) => {
    const nitro = nitroFor(options);
    await graft().setup(nitro);
    nitro.build();
    const graftRoutes = nitro.options.handlers.filter(({ handler }) =>
      handler.startsWith("#graft"),
    );
    expect(graftRoutes.map(({ route }) => route)).not.toContain("/**");
  });
});

describe("hostForPreset", () => {
  it.each([
    ["node-server", "server"],
    ["node_server", "server"],
    ["bun", "server"],
    ["deno-server", "server"],
    ["aws-amplify", "server"],
    ["aws-lambda", "function"],
    ["vercel", "function"],
    ["netlify", "function"],
    ["azure-swa", "function"],
    ["a-preset-from-next-year", "function"],
    ["cloudflare-module", "worker"],
    ["cloudflare-pages", "worker"],
  ])("%s is a %s", (preset, host) => {
    expect(hostForPreset(preset)).toBe(host);
  });
});

describe("createLeasedPool", () => {
  function pools(idleSeconds: number) {
    const opened: string[] = [];
    const closed: string[] = [];
    const clock = { seconds: 0 };
    const open = (): DbHandle => {
      const name = `pool ${opened.length + 1}`;
      opened.push(name);
      // SAFETY: the pool only ever calls close() on a handle.
      return { name, close: async () => void closed.push(name) } as unknown as DbHandle;
    };
    const pool = createLeasedPool(open, idleSeconds, () => clock.seconds * 1000);
    return { pool, opened, closed, clock };
  }

  it("shares one client between requests that keep coming", () => {
    const { pool, opened, clock } = pools(20);
    for (const at of [0, 15, 30, 45]) {
      clock.seconds = at;
      pool.lease().release();
    }
    expect(opened).toEqual(["pool 1"]);
  });

  it("opens a new client after a pause, and closes the old one", () => {
    const { pool, opened, closed, clock } = pools(20);
    pool.lease().release();
    clock.seconds = 21;
    pool.lease();
    expect(opened).toEqual(["pool 1", "pool 2"]);
    expect(closed).toEqual(["pool 1"]);
  });

  it("keeps a replaced client open until the request using it is done", () => {
    const { pool, closed, clock } = pools(20);
    const slow = pool.lease();
    clock.seconds = 21;
    pool.lease();
    expect(closed).toEqual([]);
    slow.release();
    expect(closed).toEqual(["pool 1"]);
  });
});

describe("a server with no database to reach", () => {
  const posts = defineCollection({
    name: "posts",
    description: "Posts.",
    fields: { title: field.string() },
  });
  const settings = { project: { collections: { posts }, content: { source: "database" } } };
  const event = { req: new Request("https://cms.example.com/healthz") };

  it("says HYPERDRIVE is missing on Cloudflare", async () => {
    const response = await createGraftNitro({ ...settings, host: "worker" }).handle(event);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "ENV_VAR_MISSING",
      details: { binding: "HYPERDRIVE" },
    });
  });

  it("closes a Worker's client when a setting stops the request", async () => {
    vi.stubEnv("GRAFT_TRUSTED_PROXY_HOPS", "one");
    const closing: Promise<unknown>[] = [];
    const cloudflare = {
      env: { HYPERDRIVE: { connectionString: "postgres://nobody@127.0.0.1:1/none" } },
      context: { waitUntil: (promise: Promise<unknown>) => void closing.push(promise) },
    };
    const req = Object.assign(new Request("https://cms.example.com/healthz"), {
      runtime: { cloudflare },
    });
    const response = await createGraftNitro({ ...settings, host: "worker" }).handle({ req });
    vi.unstubAllEnvs();
    expect(await response.json()).toMatchObject({
      error: "CONFIG_INVALID",
      details: { variable: "GRAFT_TRUSTED_PROXY_HOPS" },
    });
    expect(closing).toHaveLength(1);
  });
});
