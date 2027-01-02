#!/usr/bin/env node
/**
 * Record the agent session shown on /docs/what-an-agent-sees.
 *
 * The page's transcript is not typed by hand. This script builds a throwaway
 * project, runs this checkout's `graft mcp` over stdio, makes the calls an
 * agent would make, runs the `graft` commands a person would run, and writes
 * what came back into the page, between the `[//]: # "recorded: <step>"` and
 * `[//]: # "end recorded"` lines. Those are Markdown comments: they render as
 * nothing, and MDX safety allows them where it refuses `{/* … *\/}`. The prose
 * around them is left alone.
 *
 * Approvals need Postgres, so it needs a database it may write to: a fresh,
 * throwaway one on this machine. It refuses any other host, and any database
 * that already has tables, before it writes anything. Its commands run with
 * no GRAFT_* variables or cloud keys, so GRAFT_URL cannot send one of them to
 * a hosted site. To re-record, from the repository root:
 *
 *   pnpm -r --filter @usegraft/cli... run build
 *   V=.agents/skills/graft-verify/scripts
 *   URL=$($V/pg.sh up /tmp/agent-demo-pg)
 *   $V/offline.sh node examples/docs-site/scripts/record-agent-demo.mjs "$URL"
 *   $V/pg.sh down /tmp/agent-demo-pg
 *
 * The URL can also come from DATABASE_URL (`offline.sh --db "$URL" node ...`).
 * Then commit the page. Ids and timestamps change on every run; nothing else
 * should.
 *
 * Long responses are trimmed for reading. A trimmed part shows as `…`, and no
 * value that is shown is changed.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const site = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(site, "..", "..");
const cli = join(repo, "packages", "cli", "dist", "index.js");
const page = join(site, "content", "docs", "what-an-agent-sees.mdx");

// Markers for trimmed output, used while recording and while rendering.
const MORE = Symbol("trimmed");
const CUT = Symbol("cut");

const databaseUrl = process.argv[2] ?? process.env.DATABASE_URL;
if (!databaseUrl) {
  fail(
    "record-agent-demo: no database. Pass a throwaway Postgres URL as the first argument.\n" +
      "  Start one with: .agents/skills/graft-verify/scripts/pg.sh up /tmp/agent-demo-pg",
  );
}
const host = new URL(databaseUrl).hostname;
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  fail(
    `record-agent-demo: refusing to write to the database at ${host}. It migrates the database and files approvals in it.\n` +
      "  Use a throwaway Postgres on this machine: .agents/skills/graft-verify/scripts/pg.sh up /tmp/agent-demo-pg",
  );
}

// ---------------------------------------------------------------------------
// Refuse before anything writes. The recording migrates the database, compiles
// into it and files an approval, so it must start empty: a database with any
// tables in it, Graft's or anyone else's, is not a throwaway one.

{
  const { createDb } = await import("@usegraft/core/db");
  const handle = createDb(databaseUrl);
  try {
    const tables = (
      await handle.sql`
        select table_schema || '.' || table_name as name
        from information_schema.tables
        where table_schema not in ('pg_catalog', 'information_schema')
        order by 1`
    ).map((row) => row.name);
    if (tables.length > 0) {
      const found = [];
      if (tables.includes("public.approvals")) {
        const [{ count }] =
          await handle.sql`select count(*)::int as count from approvals where status = 'pending'`;
        found.push(`${count} pending approval(s)`);
      }
      if (tables.includes("public.content_index")) {
        const [{ count }] = await handle.sql`
          select count(*)::int as count from content_index
          where collection in ('authors', 'posts')`;
        found.push(`${count} authors or posts document(s) in the index`);
      }
      fail(
        `record-agent-demo: the database is not empty (${tables.length} table(s), e.g. ${tables[0]}${
          found.length > 0 ? `; ${found.join(", ")}` : ""
        }). Nothing was written.\n` +
          "  Use a fresh one: .agents/skills/graft-verify/scripts/pg.sh up /tmp/agent-demo-pg",
      );
    }
  } finally {
    await handle.close();
  }
}

// The commands run in a scrubbed environment. GRAFT_URL would send
// `graft approvals` to a hosted site while MCP used the local database, a
// revalidate URL would make the compile call a real app, and a saved
// `graft login` or a cloud credential has no business in a recording. So no
// GRAFT_* variable, no cloud keys, and a config folder with no saved logins.
const SCRUB = /^(GRAFT_|NEON_|S3_|AWS_|R2_|GITHUB_TOKEN$|GH_TOKEN$|DATABASE_URL$)/;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SCRUB.test(name)));

// ---------------------------------------------------------------------------
// The throwaway project: two collections, one author, one post.

const CONFIG = `import { defineCollection, field } from "@usegraft/core";

export const index = "postgres";

export const authors = defineCollection({
  name: "authors",
  description: "People who write posts.",
  fields: {
    name: field.string({ description: "Full name, as shown on a post." }),
  },
});

export const posts = defineCollection({
  name: "posts",
  description: "Blog posts, newest first.",
  fields: {
    title: field.string({ description: "Post headline." }),
    publishedAt: field.datetime({ description: "When the post goes live." }),
    author: field.reference({ to: "authors", description: "The author's slug." }),
    summary: field.text({ optional: true, description: "One or two sentences for listings." }),
  },
});

export const collections = { authors, posts };
`;

const project = mkdtempSync(join(tmpdir(), "graft-agent-demo-"));
mkdirSync(join(project, "content", "authors"), { recursive: true });
mkdirSync(join(project, "content", "posts"), { recursive: true });
writeFileSync(join(project, "graft.config.ts"), CONFIG);
writeFileSync(join(project, "content", "authors", "ada.mdx"), "---\nname: Ada Okafor\n---\n");
writeFileSync(
  join(project, "content", "posts", "spring-sale.mdx"),
  '---\ntitle: Spring sale\npublishedAt: "2026-03-01T09:00:00Z"\nauthor: ada\n---\n\nThe spring sale starts Monday.\n',
);
// The config imports @usegraft/core; borrow the docs site's installed copy.
symlinkSync(join(site, "node_modules"), join(project, "node_modules"));
mkdirSync(join(project, ".config"));
Object.assign(env, {
  DATABASE_URL: databaseUrl,
  GRAFT_NO_UPDATE_CHECK: "1",
  XDG_CONFIG_HOME: join(project, ".config"),
});

const graft = (...args) =>
  execFileSync(process.execPath, [cli, ...args], { cwd: project, env, encoding: "utf8" });

graft("db", "migrate");
graft("compile");

// ---------------------------------------------------------------------------
// An MCP client over stdio, the way an agent's client talks to `graft mcp`.

const server = spawn(process.execPath, [cli, "mcp"], {
  cwd: project,
  env,
  stdio: ["pipe", "pipe", "inherit"],
});
const waiting = new Map();
let nextId = 1;
let buffer = "";
server.stdout.on("data", (chunk) => {
  buffer += chunk;
  let newline;
  while ((newline = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  }
});
server.on("exit", (code) => {
  if (waiting.size > 0) fail(`record-agent-demo: graft mcp exited (code ${code}) mid-session.`);
});
const send = (message) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const request = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "record-agent-demo", version: "0" },
});
send({ method: "notifications/initialized" });

/** Recorded steps, by the id of the page region they fill. */
const steps = new Map();

/** Call a tool, record the call and its result under `step`, return the parsed result. */
async function call(step, tool, args, trim = (value) => value) {
  const response = await request("tools/call", { name: tool, arguments: args });
  if (response.error) fail(`record-agent-demo: ${tool} failed: ${JSON.stringify(response.error)}`);
  const [first, ...rest] = response.result.content;
  const result = JSON.parse(first.text);
  const record = steps.get(step) ?? [];
  record.push({
    kind: "call",
    tool,
    args,
    isError: response.result.isError === true,
    result: trim(result),
    extra: rest,
  });
  steps.set(step, record);
  return result;
}

/** Run a command in the project as a person would, and record it under `step`. */
function person(step, words) {
  const output =
    words[0] === "graft"
      ? graft(...words.slice(1))
      : execFileSync(words[0], words.slice(1), { cwd: project, env, encoding: "utf8" });
  const record = steps.get(step) ?? [];
  record.push({ kind: "shell", command: words.join(" "), output });
  steps.set(step, record);
  return output;
}

/** Record a file's contents under `step`. */
function file(step, path) {
  const record = steps.get(step) ?? [];
  record.push({ kind: "file", path, text: readFileSync(join(project, path), "utf8") });
  steps.set(step, record);
}

// ---------------------------------------------------------------------------
// The session.

// 1. The agent learns the project.
await call("learn-collections", "list_collections", {});
await call("learn-schema", "describe_schema", {});

// 2. It writes a post with a date where the schema wants a date and time.
const post = {
  collection: "posts",
  slug: "summer-sale",
  data: { title: "Summer sale", publishedAt: "2026-06-01", author: "ada" },
  body: "The summer sale starts in June.",
};
const refused = await call("write-refused", "write_content", post, (result) => ({
  ...result,
  details: {
    ...result.details,
    issues: result.details.issues.map(({ pattern: _pattern, ...issue }) => trimmed(issue)),
  },
}));
expect(refused.error === "SCHEMA_VALIDATION_FAILED", "the first write is refused", refused);
person("write-refused-disk", ["ls", "content/posts"]);

// It follows the fix: a quoted UTC timestamp.
const fixed = { ...post, data: { ...post.data, publishedAt: "2026-06-01T09:00:00Z" } };
const written = await call("write-fixed", "write_content", fixed);
expect(written.written === "posts/summer-sale.mdx", "the second write lands", written);
file("write-fixed-disk", "content/posts/summer-sale.mdx");

// 3. It tries to delete a post, and is held.
const target = { collection: "posts", slug: "spring-sale" };
const held = await call("delete-held", "delete_content", target, (result) => ({
  ...result,
  howToRecover: cut(result.howToRecover, "Once approved"),
}));
expect(held.error === "DESTRUCTIVE_OP_REQUIRES_APPROVAL", "the delete is held", held);
const approval = held.details.approvalId;
await call("delete-pending", "list_approvals", {});
const early = await call("delete-early", "delete_content", { ...target, approval });
expect(early.error === "APPROVAL_INVALID", "a retry before the decision is refused", early);

// A person looks, decides, and looks again.
person("decide", ["ls", "content/posts"]);
person("decide", ["graft", "approvals"]);
person("decide", ["graft", "approve", approval]);
person("decide", ["graft", "approvals"]);

// The agent retries with the approval, and the delete runs.
const deleted = await call("delete-approved", "delete_content", { ...target, approval });
expect(deleted.deleted === "posts/spring-sale.mdx", "the approved delete runs", deleted);
person("delete-approved-disk", ["ls", "content/posts"]);

server.stdin.end();
server.kill();

// ---------------------------------------------------------------------------
// Write the steps into the page.

let mdx = readFileSync(page, "utf8");
for (const [step, record] of steps) {
  const region = new RegExp(
    `(\\[//\\]: # "recorded: ${step}"\\n)[\\s\\S]*?(\\[//\\]: # "end recorded")`,
  );
  if (!region.test(mdx)) fail(`record-agent-demo: ${page} has no region for "${step}".`);
  mdx = mdx.replace(
    region,
    (_, open, close) => `${open}\n${joinShell(record).map(render).join("\n")}\n${close}`,
  );
}
const unfilled = [...mdx.matchAll(/\[\/\/\]: # "recorded: ([\w-]+)"/g)]
  .map((match) => match[1])
  .filter((step) => !steps.has(step));
if (unfilled.length > 0) fail(`record-agent-demo: nothing recorded for ${unfilled.join(", ")}.`);
writeFileSync(page, mdx);
rmSync(project, { recursive: true, force: true });
console.log(`record-agent-demo: wrote ${steps.size} recorded steps into ${page}`);

// ---------------------------------------------------------------------------
// Rendering. A trimmed object or array ends with a `…` line, and a cut string
// ends in `…`. Everything else is printed as JSON.

/** An object with some keys dropped: printed with a closing `…`. */
function trimmed(object) {
  return { ...object, [MORE]: true };
}

/** A string kept up to (not including) `marker`, printed ending in `…`. */
function cut(text, marker) {
  const at = text.indexOf(marker);
  if (at < 0) fail(`record-agent-demo: "${marker}" is no longer in: ${text}`);
  return { [CUT]: text.slice(0, at).trimEnd() };
}

function json(value, indent = "") {
  if (value && typeof value === "object" && CUT in value) {
    return `${JSON.stringify(value[CUT]).slice(0, -1)} …"`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const inner = `${indent}  `;
    return `[\n${value.map((item) => inner + json(item, inner)).join(",\n")}\n${indent}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    const more = value[MORE] === true;
    if (entries.length === 0 && !more) return "{}";
    const inner = `${indent}  `;
    const lines = entries.map(
      ([key, item]) => `${inner}${JSON.stringify(key)}: ${json(item, inner)}`,
    );
    if (more) lines.push(`${inner}…`);
    return `{\n${lines.join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/** Commands a person runs one after another read as one terminal session. */
function joinShell(record) {
  const joined = [];
  for (const entry of record) {
    const last = joined.at(-1);
    if (entry.kind === "shell" && last?.kind === "shell") {
      joined[joined.length - 1] = { ...last, lines: [...last.lines, "", ...shellLines(entry)] };
    } else {
      joined.push(entry.kind === "shell" ? { ...entry, lines: shellLines(entry) } : entry);
    }
  }
  return joined;
}

function shellLines(entry) {
  return [`$ ${entry.command}`, entry.output.trimEnd()];
}

function render(entry) {
  if (entry.kind === "call") {
    const args = JSON.stringify(entry.args);
    const lines = [
      "// arguments",
      args.length <= 72 ? args : json(entry.args),
      entry.isError ? "// result (isError: true)" : "// result",
      json(entry.result),
      ...entry.extra.map((part) => `// and a ${part.type}\n${JSON.stringify(part)}`),
    ];
    return block(entry.tool, "the agent", "jsonc", lines.join("\n"));
  }
  if (entry.kind === "shell") {
    return block("Terminal", "a person", "text", entry.lines.join("\n"));
  }
  return block(entry.path, undefined, "mdx", entry.text.trimEnd());
}

function block(title, note, lang, text) {
  const open = note
    ? `<CodeBlock title="${title}" note="${note}">`
    : `<CodeBlock title="${title}">`;
  return `${open}\n\n\`\`\`${lang}\n${text}\n\`\`\`\n\n</CodeBlock>\n`;
}

function expect(ok, what, value) {
  if (!ok) fail(`record-agent-demo: expected ${what}, got ${JSON.stringify(value, null, 2)}`);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
