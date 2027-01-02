/**
 * Builds this app for one Nitro preset after another, serves each build the
 * way its host would, and sends every one the same requests `graft serve`
 * answers: health, functions, the content API, MCP with a write and a read
 * back, and Studio with sign-in.
 *
 *   DATABASE_URL=postgres://… pnpm smoke [preset…]
 *
 * Each preset gets a database of its own on that server, dropped afterwards.
 * Bun and Deno run when their binaries are on PATH, and a preset named on the
 * command line must run.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { createDb } from "@usegraft/core/db";

const app = fileURLToPath(new URL(".", import.meta.url));
const node = process.execPath;
const output = ".output/server/index.mjs";
const through = (preset) => (port) => [node, "serve-output.mjs", preset, String(port)];

const token = randomBytes(24).toString("hex");
const studioSecret = randomBytes(32).toString("hex");

/** How to run each preset's build. The rest build the same server as `node-server`. */
const PRESETS = {
  "node-server": () => [node, output],
  "node-cluster": () => [node, output],
  bun: () => ["bun", output],
  "deno-server": () => ["deno", "run", "-A", output],
  "aws-lambda": through("aws-lambda"),
  "aws-amplify": () => [node, ".amplify-hosting/compute/default/server.js"],
  "azure-swa": through("azure-swa"),
  vercel: through("vercel"),
  netlify: through("netlify"),
  "cloudflare-module": (port) => [
    "wrangler",
    "dev",
    "--config",
    ".output/server/wrangler.json",
    "--ip",
    "127.0.0.1",
    "--port",
    String(port),
    "--inspector-port",
    "0",
    "--var",
    `GRAFT_STUDIO_SECRET:${studioSecret}`,
    "--var",
    `GRAFT_DEV_TOKEN:${token}`,
  ],
  standard: through("standard"),
};

const admin = process.env.DATABASE_URL;
if (!admin) throw new Error("Set DATABASE_URL to a Postgres server this may create databases on.");

function assert(condition, message, detail) {
  if (condition) return;
  const shown = detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 600)}`;
  throw new Error(`${message}${shown}`);
}

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

/** Start a build and wait until /healthz answers. Resolves with the setup code it logged. */
async function serve(command, port, databaseUrl) {
  const child = spawn(command[0], command.slice(1), {
    cwd: app,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      NITRO_PORT: String(port),
      HOST: "127.0.0.1",
      NITRO_CLUSTER_WORKERS: "2",
      DATABASE_URL: databaseUrl,
      WRANGLER_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: databaseUrl,
      WRANGLER_SEND_METRICS: "false",
      GRAFT_STUDIO_SECRET: studioSecret,
      GRAFT_DEV_TOKEN: token,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (data) => (log += data));
  const exited = once(child, "exit").catch((error) => (log += error.message));
  const stop = async () => {
    if (child.pid && child.exitCode === null) child.kill("SIGTERM");
    await exited;
  };
  const deadline = Date.now() + 30_000;
  for (;;) {
    if (!child.pid || child.exitCode !== null) throw new Error(`the server stopped:\n${log}`);
    try {
      await fetch(`http://127.0.0.1:${port}/healthz`);
      return { stop, log: () => log };
    } catch {
      if (Date.now() > deadline) {
        await stop();
        throw new Error(`the server never answered:\n${log}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

async function check(origin, log) {
  const call = async (path, { body, headers, ...init } = {}) => {
    const response = await fetch(origin + path, {
      redirect: "manual",
      ...init,
      method: init.method ?? (body === undefined ? "GET" : "POST"),
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const bytes = Buffer.from(await response.arrayBuffer());
    const json = response.headers.get("content-type")?.includes("json");
    return { response, bytes, data: json ? JSON.parse(bytes.toString("utf8")) : undefined };
  };
  const tool = async (name, args) => {
    const { data } = await call("/api/mcp", {
      body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
      },
    });
    assert(data?.result && !data.result.isError, `${name} failed`, data);
    return data.result.structuredContent;
  };

  const health = await call("/healthz");
  assert(health.data?.ok === true && health.data.collections === 1, "/healthz", health.data);
  const echo = await call("/api/fn/echo", { body: { message: "hi" } });
  assert(echo.data?.data?.echoed === "hi", "POST /api/fn/echo", echo.data);
  const lost = await call("/nowhere");
  assert(lost.response.status === 404 && lost.data.error === "ROUTE_NOT_FOUND", "404", lost.data);

  const anonymous = await call("/api/mcp", {
    body: { jsonrpc: "2.0", id: 1, method: "tools/list" },
    headers: { accept: "application/json, text/event-stream" },
  });
  assert(anonymous.response.status === 401, "MCP let an anonymous caller in", anonymous.data);
  const registry = await tool("list_registry", {});
  assert(registry.items.length > 0, "list_registry is empty");
  await tool("write_content", {
    collection: "posts",
    slug: "hello",
    data: { title: "Hello from Nitro" },
    body: "Written over MCP.",
  });

  // The owner signs up with the code the server logged, then publishes the
  // agent's draft. Only then may the public read it.
  const before = await call("/api/content/v1/documents?collection=posts");
  assert(before.data?.rows?.length === 0, "a draft is public", before.data);
  const code = await setupCode(log);
  const signedUp = await call("/api/studio/v1/auth/setup", {
    body: { code, email: "owner@example.com", password: "correct horse battery" },
    headers: { origin },
  });
  const cookie = signedUp.response.headers.getSetCookie()[0]?.split(";")[0];
  assert(signedUp.response.status === 200 && cookie, "creating the owner", signedUp.data);
  const published = await call("/api/studio/v1/drafts/publish", {
    body: { paths: ["posts/hello.mdx"] },
    headers: { origin, cookie },
  });
  assert(published.response.status === 200, "publishing the draft", published.data);

  // Twenty at once: more requests than a function's pool has connections.
  const reads = await Promise.all(
    Array.from({ length: 20 }, () => call("/api/content/v1/documents?collection=posts")),
  );
  for (const { data } of reads) {
    assert(data?.rows?.[0]?.slug === "hello", "the content API lost the write", data);
  }

  const shell = await call("/studio/");
  assert([200, 302].includes(shell.response.status), "GET /studio/", shell.data);
  assert(shell.response.headers.get("x-frame-options") === "DENY", "Studio can be framed", [
    ...shell.response.headers,
  ]);
  const assets = new URL("../../../studio/dist/ui/assets/", import.meta.url);
  for (const extension of [".js", ".woff2"]) {
    const name = readdirSync(assets).find((file) => file.endsWith(extension));
    const { response, bytes } = await call(`/studio/assets/${name}`);
    assert(response.status === 200, `GET /studio/assets/${name}`, response.status);
    assert(bytes.equals(readFileSync(new URL(name, assets))), `${name} arrived changed`);
  }
}

/** The code the first visit to Studio needs, from the server's log. */
async function setupCode(log) {
  for (let tries = 0; tries < 50; tries += 1) {
    const code = /setup code ([A-Z0-9-]+)\./.exec(log())?.[1];
    if (code) return code;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("the server never logged Studio's setup code");
}

/** A database named for this run, and how to drop it. */
async function scratch(sql, preset) {
  const name = `graft_nitro_${preset.replaceAll("-", "_")}_${randomBytes(3).toString("hex")}`;
  await sql.unsafe(`create database ${name}`);
  const url = new URL(admin);
  url.pathname = `/${name}`;
  return { url: url.href, drop: () => sql.unsafe(`drop database ${name} with (force)`) };
}

const asked = process.argv.slice(2);
const presets = asked.length > 0 ? asked : Object.keys(PRESETS);
const { sql, close } = createDb(admin);
const failed = [];
for (const preset of presets) {
  const command = PRESETS[preset];
  if (!command) throw new Error(`smoke.mjs cannot run the preset "${preset}"`);
  // Amplify always calls its server on port 3000.
  const port = preset === "aws-amplify" ? 3000 : await freePort();
  const [binary] = command(port);
  if (asked.length === 0 && spawnSync(binary, ["--version"]).error) {
    console.log(`- ${preset}: skipped, ${binary} is not installed`);
    continue;
  }
  const built = spawnSync("nitro", ["build", "--preset", preset], { cwd: app, encoding: "utf8" });
  let database;
  let server;
  try {
    database = await scratch(sql, preset);
    if (built.status !== 0) throw new Error(`the build failed:\n${built.stdout}${built.stderr}`);
    server = await serve(command(port), port, database.url);
    await check(`http://127.0.0.1:${port}`, server.log);
    console.log(`✓ ${preset}`);
  } catch (error) {
    failed.push(preset);
    console.error(`✗ ${preset}: ${error.message}\n${server?.log() ?? ""}`);
  } finally {
    await server?.stop();
    await database?.drop();
  }
}
await close();
if (failed.length > 0) {
  console.error(`failed: ${failed.join(", ")}`);
  process.exit(1);
}
