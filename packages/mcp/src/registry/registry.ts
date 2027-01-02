/**
 * Locate, load, validate, and resolve bundled registry items.
 *
 * The registry is local-first: items live under this package's `registry/`
 * directory (resolved via import.meta.url so it works from src in tests and from
 * dist when installed). A remote HTTP registry would swap `registryRoot` +
 * `loadItem` for a fetch — the manifest shape is already the wire format.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GraftError, type RegistryItemDescriptor } from "@usegraft/core/contracts";
import { registryItemSchema, type RegistryItem } from "./manifest";
import { satisfies } from "./version";

const MANIFEST_FILE = "registry.item.json";

/**
 * The bundled registry root: `registry/` in the nearest folder above this file
 * that has a package.json. Found rather than counted in `..` steps, because
 * this file and the one it is built into sit at different depths. Built from
 * `import.meta.url` via path.join rather than
 * `new URL("../registry", import.meta.url)` so bundlers (Turbopack in the Next
 * example) don't try to statically resolve the directory as a module asset; it
 * stays plain runtime code. The MCP server never reads it once built: its
 * catalogue is written in by tsup.config.ts.
 */
export function registryRoot(): string {
  const start = dirname(fileURLToPath(import.meta.url));
  for (let at = start; ; at = dirname(at)) {
    if (existsSync(join(at, "package.json"))) return join(at, "registry");
    if (at === dirname(at)) return join(start, "registry");
  }
}

/** Names of every bundled item (a subdirectory holding a manifest), sorted. */
export function listItemNames(root = registryRoot()): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, MANIFEST_FILE)))
    .map((entry) => entry.name)
    .sort();
}

/** The shape a registry item name may take — the same one manifests declare. */
const ITEM_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function assertItemName(name: string): void {
  if (ITEM_NAME_RE.test(name)) return;
  throw new GraftError({
    code: "REGISTRY_ITEM_INVALID",
    message: `"${name}" is not a registry item name.`,
    fix: 'Item names are kebab-case: lowercase letters, digits and single hyphens, e.g. "comments". Call list_registry to see what is available.',
    details: { name, pattern: ITEM_NAME_RE.source },
  });
}

/** Load + validate one item by name. Throws REGISTRY_ITEM_NOT_FOUND / _INVALID. */
export function loadItem(name: string, root = registryRoot()): RegistryItem {
  // Validate before joining. `describe_item` passes a raw MCP argument through
  // to here, so "../../../../etc" used to reach existsSync and the error
  // branches then told the caller apart: NOT_FOUND, a JSON parse message
  // quoting the probed file's first bytes, or a schema failure. That is a
  // filesystem existence and content-shape oracle driven by client input.
  assertItemName(name);
  const dir = join(root, name);
  const manifestPath = join(dir, MANIFEST_FILE);
  if (!existsSync(manifestPath)) {
    throw itemNotFound(name, listItemNames(root));
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new GraftError({
      code: "REGISTRY_ITEM_INVALID",
      message: `Item "${name}" has an unparseable ${MANIFEST_FILE}: ${error instanceof Error ? error.message : String(error)}`,
      fix: "This is a registry bug: the manifest must be valid JSON. Fix the item or report it.",
      details: { name },
    });
  }

  const parsed = registryItemSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => ({
      path: i.path.join("."),
      message: i.message,
    }));
    throw new GraftError({
      code: "REGISTRY_ITEM_INVALID",
      message: `Item "${name}" has an invalid ${MANIFEST_FILE}.`,
      fix: "This is a registry bug: the manifest does not match the item schema (see details.issues). Fix the item or report it.",
      details: { name, issues },
    });
  }
  if (parsed.data.name !== name) {
    throw new GraftError({
      code: "REGISTRY_ITEM_INVALID",
      message: `Item in "${name}/" declares name "${parsed.data.name}". It must match its directory.`,
      fix: "Rename the directory or the manifest `name` so they agree.",
      details: { name, declared: parsed.data.name },
    });
  }

  return { ...parsed.data, dir };
}

function itemNotFound(name: string, available: string[]): GraftError {
  return new GraftError({
    code: "REGISTRY_ITEM_NOT_FOUND",
    message: `No registry item named "${name}".`,
    fix: `Add one of the available items instead: ${available.join(", ") || "(none bundled)"}.`,
    details: { name, available },
  });
}

/**
 * Find one item in a catalogue read ahead of time. For a server bundled into
 * one file, which has no registry/ directory beside it to read.
 */
export function findItem(
  name: string,
  items: readonly RegistryItemDescriptor[],
): RegistryItemDescriptor {
  assertItemName(name);
  const item = items.find((entry) => entry.name === name);
  if (item) return item;
  throw itemNotFound(
    name,
    items.map((entry) => entry.name),
  );
}

export interface ResolveOptions {
  /** Registry root override (tests point this at a fixture dir). */
  root?: string;
  /** Installed @usegraft/core version, to gate each item's graftVersion. Skipped if omitted. */
  coreVersion?: string;
}

/**
 * Resolve items plus their `registryDependencies` — transitively, deduped,
 * dependency-first (post-order). Cycles are broken (an item already being
 * visited is skipped). A version mismatch throws REGISTRY_ITEM_INVALID.
 */
export function resolveItems(
  names: readonly string[],
  options: ResolveOptions = {},
): RegistryItem[] {
  const root = options.root ?? registryRoot();
  const resolved: RegistryItem[] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();

  const visit = (name: string): void => {
    if (done.has(name) || visiting.has(name)) return;
    visiting.add(name);
    const item = loadItem(name, root);
    if (options.coreVersion && !satisfies(options.coreVersion, item.graftVersion)) {
      throw new GraftError({
        code: "REGISTRY_ITEM_INVALID",
        message: `Item "${name}" needs @usegraft/core ${item.graftVersion}, but ${options.coreVersion} is installed.`,
        fix: `Move @usegraft/core into ${item.graftVersion}, or use a version of "${name}" compatible with ${options.coreVersion}.`,
        details: { name, needs: item.graftVersion, installed: options.coreVersion },
      });
    }
    for (const dep of item.registryDependencies) visit(dep);
    visiting.delete(name);
    done.add(name);
    resolved.push(item);
  };

  for (const name of names) visit(name);
  return resolved;
}

/**
 * The agent-facing description of one item (the `describe_item` MCP shape).
 * Drops the machine-specific absolute `dir` and reduces files to what an agent
 * needs: where they land and their role. `llms` becomes a boolean flag.
 */
export function describeItem(item: RegistryItem): RegistryItemDescriptor {
  return {
    name: item.name,
    type: item.type,
    description: item.description,
    graftVersion: item.graftVersion,
    dependencies: item.dependencies,
    registryDependencies: item.registryDependencies,
    files: item.files.map((file) => ({ target: file.target, role: file.role })),
    llms: item.llms !== undefined,
  };
}

/**
 * Every bundled item as a descriptor, sorted by name — the `list_registry`
 * source. Loads + validates each manifest, so a malformed bundled item surfaces
 * as REGISTRY_ITEM_INVALID here too.
 */
export function listItems(root = registryRoot()): RegistryItemDescriptor[] {
  return listItemNames(root).map((name) => describeItem(loadItem(name, root)));
}
