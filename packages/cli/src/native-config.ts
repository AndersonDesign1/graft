/**
 * Loading graft.config with Node's own module loader.
 *
 * Node runs the TypeScript in a config once its types are stripped, and that
 * takes a few milliseconds where a transpiler takes about sixty, on every
 * command. Two hooks cover what a config may do that Node alone refuses:
 * import `./graft` or `./posts` with no extension, as bundlers allow, and be
 * read fresh after an edit, for `graft dev`.
 *
 * This is the fast path, not the only one. Whatever it can't load (an enum, a
 * JSON import, CommonJS) throws here, and config.ts loads the file with jiti.
 */
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * On the address of every file of the project's own, and on no package's. The
 * number goes up on each load, so a reload runs the files again instead of
 * getting the ones Node already has.
 */
const LOAD = "graft-config";
const EXTENSIONS = [".ts", ".mts", ".js", ".mjs"];
const TYPED = /\.m?ts$/;

/** The config is fine, and is for another loader to read. */
class NodeCannotLoad extends Error {}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const isFile = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isFile() === true;

/** The file a relative import means, the way a bundler reads it. */
function findImport(path: string): string | undefined {
  if (isFile(path)) return path;
  // TypeScript also lets `./posts.js` name the posts.ts it compiles from.
  const source = path.replace(/\.(m?)js$/, ".$1ts");
  if (source !== path && isFile(source)) return source;
  for (const base of [path, join(path, "index")]) {
    for (const extension of EXTENSIONS) {
      if (isFile(base + extension)) return base + extension;
    }
  }
  return undefined;
}

function strippedFile(path: string): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "graft", "config", `${sha256(resolve(path)).slice(0, 32)}.json`);
}

/**
 * A TypeScript file as JavaScript, kept on disk until the file changes:
 * stripping is quick, but loading Node's stripper is most of a command.
 */
function javascriptOf(path: string): string {
  const typed = readFileSync(path, "utf8");
  const key = sha256(`${process.version}\0${typed}`);
  const cache = strippedFile(path);
  try {
    const kept: unknown = JSON.parse(readFileSync(cache, "utf8"));
    if (typeof kept === "object" && kept !== null && "key" in kept && kept.key === key) {
      if ("code" in kept && typeof kept.code === "string") return kept.code;
    }
  } catch {
    // Nothing kept yet, or nothing readable.
  }
  const code = withoutWarning(() => stripTypeScriptTypes(typed));
  try {
    mkdirSync(dirname(cache), { recursive: true, mode: 0o700 });
    const temp = `${cache}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify({ key, code }), { mode: 0o600 });
    renameSync(temp, cache);
  } catch {
    // A cache that can't be written only costs the next run a few milliseconds.
  }
  return code;
}

/** Node marks its type stripper experimental, which is ours to know and not the reader's. */
function withoutWarning<T>(work: () => T): T {
  const { emitWarning } = process;
  process.emitWarning = () => {};
  try {
    return work();
  } finally {
    process.emitWarning = emitWarning;
  }
}

const loadOf = (url: string | undefined): string | null =>
  url?.startsWith("file:") ? new URL(url).searchParams.get(LOAD) : null;

function projectUrl(path: string, load: string): string {
  const url = pathToFileURL(realpathSync(path));
  url.searchParams.set(LOAD, load);
  return url.href;
}

let hooked = false;
/** The loads whose files came through the hooks. */
const reached = new Set<string>();

/** Left in place once added: a function in the config may import a file when it runs. */
function addHooks(): void {
  if (hooked) return;
  hooked = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const load = loadOf(context.parentURL);
      if (load === null) return nextResolve(specifier, context);
      if (/^\.{0,2}\//.test(specifier)) {
        const found = findImport(fileURLToPath(new URL(specifier, context.parentURL)));
        if (found !== undefined) return { url: projectUrl(found, load), shortCircuit: true };
      }
      const resolved = nextResolve(specifier, context);
      // A package of the same workspace that exports its TypeScript is edited
      // like the project's own files, so it loads like one.
      if (
        resolved.url.startsWith("file:") &&
        TYPED.test(new URL(resolved.url).pathname) &&
        !resolved.url.includes("/node_modules/")
      ) {
        return { url: projectUrl(fileURLToPath(resolved.url), load), shortCircuit: true };
      }
      return resolved;
    },
    load(url, context, nextLoad) {
      const load = loadOf(url);
      if (load === null) return nextLoad(url, context);
      reached.add(load);
      const path = fileURLToPath(url);
      if (TYPED.test(path)) {
        return { format: "module", source: javascriptOf(path), shortCircuit: true };
      }
      const loaded = nextLoad(url, context);
      // Node keeps CommonJS by file name, so a reload would get the old one.
      if (loaded.format !== "module") throw new NodeCannotLoad(`${path} is not an ES module.`);
      return loaded;
    },
  });
}

let loads = 0;

/**
 * The module graft.config exports. Throws when Node can't load it, or when it
 * uses a default export: jiti reads settings from one, and Node does not.
 */
export async function importConfig(configPath: string): Promise<Record<string, unknown>> {
  addHooks();
  loads += 1;
  const load = String(loads);
  let mod: Record<string, unknown>;
  try {
    mod = await import(projectUrl(configPath, load));
  } catch (error) {
    // Whoever answered import(), it was not Node, so this is not the config's.
    if (!reached.delete(load)) throw new NodeCannotLoad(String(error), { cause: error });
    throw error;
  }
  // A test runner can answer import() itself, without these hooks, and then a
  // reload would get files it has kept.
  if (!reached.delete(load)) throw new NodeCannotLoad(`${configPath} was not loaded by Node.`);
  if (mod.collections === undefined || "default" in mod) {
    throw new NodeCannotLoad(`${configPath} has a default export, or no collections.`);
  }
  return mod;
}
