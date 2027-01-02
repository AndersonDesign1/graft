/**
 * graft import v0-cms — turn a v0 CMS project into a Graft project.
 *
 * v0 CMS keeps entries as Markdown with YAML frontmatter at
 * `.v0-cms/<collection>/<slug>.md`, and declares collections with Zod in an
 * optional `v0-cms.config.ts`. Graft keeps MDX at
 * `content/<collection>/<slug>.mdx` and declares collections with `field`
 * builders in `graft.config.ts`. The two are close enough that the move is
 * mechanical, so this does it: one schema walk, one pass over the entries.
 *
 * Everything is planned before anything is written. The plan is validated
 * against the Graft collections it will generate, so a document that would
 * fail `graft compile` is named here, with its file, instead of later.
 * `.v0-cms/` and uploaded images are left where they are.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { GraftError } from "@usegraft/core/contracts";
import { defineCollection, field, type FieldDefinition } from "@usegraft/core";
import { markdownToMdx } from "@usegraft/core/mdx";
import { readFrontmatter, writeFrontmatter } from "@usegraft/core/mdx/frontmatter";
import {
  barrelSource,
  COLLECTIONS_BARREL_FILE,
  collectionsBarrelSource,
} from "@usegraft/mcp/registry";
import { createJiti } from "jiti";
import { CONFIG_FILENAMES } from "../config";
import { GITIGNORE_TEMPLATE, llmsTemplate } from "./init";

/* ---- the data shape ------------------------------------------------------- */

/** What a v0 CMS field becomes in Graft, decided once per field. */
export type ImportedType =
  | { kind: "string"; format?: "date" | "datetime" | "image" }
  | { kind: "url" }
  | { kind: "email" }
  | { kind: "color" }
  | { kind: "text"; markdown: boolean }
  | { kind: "number"; int: boolean }
  | { kind: "boolean" }
  | { kind: "select"; values: string[] }
  | { kind: "reference"; to: string }
  | { kind: "array"; of: ImportedField }
  | { kind: "object"; fields: Record<string, ImportedField> }
  /** A Zod type with no Graft counterpart. Kept as JSON so no value is lost. */
  | { kind: "json"; zodType: string };

export interface ImportedField {
  type: ImportedType;
  optional: boolean;
  /** v0 applies defaults on read; Graft has none, so they are written into each document. */
  default?: { value: unknown };
  label?: string;
  description?: string;
}

export interface ImportedCollection {
  /** The Graft collection name, and its folder under content/. */
  name: string;
  /** The folder under .v0-cms/ it came from. */
  source: string;
  label?: string;
  /** Whether the collection came from v0-cms.config, or from a folder with the default schema. */
  fromConfig: boolean;
  fields: Record<string, ImportedField>;
}

export interface ImportedDocument {
  collection: string;
  slug: string;
  /** Path relative to the project, under .v0-cms/. */
  from: string;
  /** Path relative to the project, under content/. */
  to: string;
  frontmatter: Record<string, unknown>;
  body: string;
}

export interface ImportProblem {
  file: string;
  message: string;
}

export interface ImportPlan {
  projectDir: string;
  collections: ImportedCollection[];
  documents: ImportedDocument[];
  /** Entries whose file name was not a kebab-case slug, and the slug they get. */
  renamed: Array<{ collection: string; from: string; to: string }>;
  /** Bodies rewritten so they compile as MDX. */
  converted: string[];
  /** Fields with no Graft type, kept as JSON. */
  warnings: string[];
  /** What stops a document compiling. The import still writes it, so it can be fixed in place. */
  problems: ImportProblem[];
  /** Files the import writes, relative to the project. */
  files: Record<string, string>;
}

/* ---- names ---------------------------------------------------------------- */

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Kebab-case, the only form a Graft slug or collection folder takes. */
export function toSlug(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Names the generated config declares or imports itself, and words JavaScript reserves. */
const TAKEN_IDENTIFIERS = new Set([
  "index",
  "collections",
  "functions",
  "primitives",
  "defineCollection",
  "field",
  "mergePrimitives",
  "arguments",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "eval",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

/** A local name for each collection, unique and never one the config already uses. */
function collectionIdentifiers(names: string[]): Map<string, string> {
  const used = new Set(TAKEN_IDENTIFIERS);
  const ids = new Map<string, string>();
  for (const name of names) {
    const camel = name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
    const base = /^[0-9]/.test(camel) || used.has(camel) ? `${camel}Collection` : camel;
    let id = /^[0-9]/.test(base) ? `c${base}` : base;
    for (let n = 2; used.has(id); n++) id = `${base}${n}`;
    used.add(id);
    ids.set(name, id);
  }
  return ids;
}

/* ---- reading v0's Zod schemas --------------------------------------------- */

interface ZodLike {
  _zod: { def: Record<string, unknown> & { type: string } };
  meta?: () => Record<string, unknown> | undefined;
  description?: string;
}

function isZod(value: unknown): value is ZodLike {
  return typeof value === "object" && value !== null && "_zod" in value;
}

function metaOf(schema: ZodLike): Record<string, unknown> {
  const meta = typeof schema.meta === "function" ? schema.meta() : undefined;
  return meta ?? {};
}

/**
 * One v0 field, read structurally from Zod's `_zod.def` the way v0 CMS reads
 * it, so it works with whichever zod instance the project's config used.
 */
export function describeZodField(schema: ZodLike, path: string, warnings: string[]): ImportedField {
  let current = schema;
  let optional = false;
  let defaultValue: { value: unknown } | undefined;
  let label: string | undefined;
  let description: string | undefined;

  const collectMeta = (s: ZodLike) => {
    const meta = metaOf(s);
    if (label === undefined && typeof meta.title === "string") label = meta.title;
    if (description === undefined && typeof meta.description === "string")
      description = meta.description;
  };

  for (;;) {
    collectMeta(current);
    const def = current._zod.def;
    if (def.type === "optional" || def.type === "nullable") {
      optional = true;
    } else if (def.type === "default" || def.type === "prefault") {
      defaultValue = { value: structuredClone(def.defaultValue) };
    } else {
      break;
    }
    const inner = def.innerType;
    if (!isZod(inner)) break;
    current = inner;
  }

  const def = current._zod.def;
  const meta = metaOf(current);
  const widget = typeof meta.widget === "string" ? meta.widget : undefined;
  let type: ImportedType;

  switch (def.type) {
    case "string": {
      if (widget === "reference" && typeof meta.collection === "string") {
        type = { kind: "reference", to: meta.collection };
      } else if (widget === "markdown" || widget === "textarea") {
        type = { kind: "text", markdown: widget === "markdown" };
      } else if (widget === "color") {
        type = { kind: "color" };
      } else if (widget === "image") {
        type = { kind: "string", format: "image" };
      } else if (def.format === "url" || def.format === "email") {
        type = { kind: def.format };
      } else if (def.format === "date" || def.format === "datetime") {
        type = { kind: "string", format: def.format };
      } else {
        type = { kind: "string" };
      }
      break;
    }
    case "number": {
      const checks = Array.isArray(def.checks) ? (def.checks as ZodLike[]) : [];
      const int = checks.some((check) => {
        const format = check._zod.def.format;
        return format === "safeint" || format === "int32" || format === "uint32";
      });
      type = { kind: "number", int };
      break;
    }
    case "boolean":
      type = { kind: "boolean" };
      break;
    case "enum": {
      const entries = def.entries as Record<string, string | number>;
      const values = Object.values(entries).map(String);
      type = { kind: "select", values };
      break;
    }
    case "array": {
      const element = def.element;
      type = isZod(element)
        ? {
            kind: "array",
            of: { ...describeZodField(element, `${path}[]`, warnings), optional: false },
          }
        : { kind: "json", zodType: "array" };
      break;
    }
    case "object": {
      const shape = (def.shape ?? {}) as Record<string, unknown>;
      type = { kind: "object", fields: describeZodShape(shape, path, warnings) };
      break;
    }
    default:
      warnings.push(
        `${path}: a Zod "${def.type}" has no Graft field type, so it is imported as field.json().`,
      );
      type = { kind: "json", zodType: def.type };
  }

  return {
    type,
    optional: optional && defaultValue === undefined,
    ...(defaultValue ? { default: defaultValue } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

function describeZodShape(
  shape: Record<string, unknown>,
  path: string,
  warnings: string[],
): Record<string, ImportedField> {
  const fields: Record<string, ImportedField> = {};
  for (const [key, schema] of Object.entries(shape)) {
    if (!isZod(schema)) continue;
    fields[key] = describeZodField(schema, `${path}.${key}`, warnings);
  }
  return fields;
}

/** v0 CMS's `defaultSchema`, for folders the config does not declare. */
export const V0_DEFAULT_FIELDS: Record<string, ImportedField> = {
  title: { type: { kind: "string" }, optional: false },
  description: { type: { kind: "text", markdown: false }, optional: true },
  date: { type: { kind: "string", format: "date" }, optional: true },
  status: {
    type: { kind: "select", values: ["draft", "published"] },
    optional: false,
    default: { value: "draft" },
  },
  tags: {
    type: { kind: "array", of: { type: { kind: "string" }, optional: false } },
    optional: false,
    default: { value: [] },
  },
  image: { type: { kind: "string", format: "image" }, optional: true, label: "Cover image" },
};

/* ---- Graft fields, as values and as source -------------------------------- */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/;

const FORMAT_HELP: Record<string, string> = {
  date: "A date, YYYY-MM-DD.",
  datetime: "A date and time, YYYY-MM-DDTHH:mm.",
  image: "An image URL.",
};

const FORMAT_PATTERN: Record<string, RegExp> = {
  date: DATE_PATTERN,
  datetime: DATETIME_PATTERN,
};

interface Options {
  optional?: true;
  label?: string;
  description?: string;
  pattern?: RegExp;
}

function optionsFor(spec: ImportedField): Options {
  const type = spec.type;
  const format = type.kind === "string" ? type.format : undefined;
  const fallback =
    format !== undefined
      ? FORMAT_HELP[format]
      : type.kind === "text" && type.markdown
        ? "Markdown."
        : undefined;
  const description = spec.description ?? fallback;
  const pattern = format !== undefined ? FORMAT_PATTERN[format] : undefined;
  return {
    ...(spec.optional ? { optional: true as const } : {}),
    ...(spec.label !== undefined ? { label: spec.label } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(pattern !== undefined ? { pattern } : {}),
  };
}

/** The Graft field for an imported one, to validate documents before writing them. */
export function toGraftField(spec: ImportedField): FieldDefinition {
  const options = optionsFor(spec);
  const { pattern: _pattern, ...base } = options;
  const type = spec.type;
  switch (type.kind) {
    case "string":
      return field.string(options);
    case "url":
      return field.url(base);
    case "email":
      return field.email(base);
    case "color":
      return field.color(base);
    case "text":
      return field.text(base);
    case "number":
      return field.number({ ...base, ...(type.int ? { int: true } : {}) });
    case "boolean":
      return field.boolean(base);
    case "json":
      return field.json(base);
    case "reference":
      return field.reference({ ...base, to: type.to });
    case "select": {
      const [first, ...rest] = type.values;
      if (first === undefined) return field.json(base);
      return field.select({ ...base, options: [first, ...rest] });
    }
    case "array":
      return field.array({ ...base, of: toGraftField(type.of) });
    case "object":
      return field.object({
        ...base,
        fields: Object.fromEntries(
          Object.entries(type.fields).map(([key, inner]) => [key, toGraftField(inner)]),
        ),
      });
  }
}

const q = (value: string) => JSON.stringify(value);

function optionsSource(options: Options, extra: string[] = []): string {
  const parts = [...extra];
  if (options.optional) parts.push("optional: true");
  if (options.label !== undefined) parts.push(`label: ${q(options.label)}`);
  if (options.description !== undefined) parts.push(`description: ${q(options.description)}`);
  if (options.pattern !== undefined) parts.push(`pattern: ${options.pattern.toString()}`);
  return parts.length === 0 ? "" : `{ ${parts.join(", ")} }`;
}

/** The same field as {@link toGraftField}, as the source written into graft.config.ts. */
export function fieldSource(spec: ImportedField, indent = "    "): string {
  const options = optionsFor(spec);
  const { pattern: _pattern, ...base } = options;
  const type = spec.type;
  const inner = `${indent}  `;
  switch (type.kind) {
    case "string":
      return `field.string(${optionsSource(options)})`;
    case "url":
    case "email":
    case "color":
      return `field.${type.kind}(${optionsSource(base)})`;
    case "text":
      return `field.text(${optionsSource(base)})`;
    case "number":
      return `field.number(${optionsSource(base, type.int ? ["int: true"] : [])})`;
    case "boolean":
      return `field.boolean(${optionsSource(base)})`;
    case "json":
      return `field.json(${optionsSource(base)})`;
    case "reference":
      return `field.reference(${optionsSource(base, [`to: ${q(type.to)}`])})`;
    case "select":
      return type.values.length === 0
        ? `field.json(${optionsSource(base)})`
        : `field.select(${optionsSource(base, [`options: [${type.values.map(q).join(", ")}]`])})`;
    case "array":
      return `field.array(${optionsSource(base, [`of: ${fieldSource(type.of, indent)}`])})`;
    case "object": {
      const lines = Object.entries(type.fields).map(
        ([key, f]) => `${inner}  ${keySource(key)}: ${fieldSource(f, `${inner}  `)},`,
      );
      return `field.object(${optionsSource(base, [`fields: {\n${lines.join("\n")}\n${inner}}`])})`;
    }
  }
}

function keySource(key: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(key) ? key : q(key);
}

/* ---- frontmatter values --------------------------------------------------- */

interface ConvertContext {
  /** Per collection, the old slug and the new one, for entries that were renamed. */
  slugs: Map<string, Map<string, string>>;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** YAML parses an unquoted date to a Date; v0 stores the text, so put the text back. */
function dateText(value: Date, format: "date" | "datetime" | undefined): string {
  if (format === "date") return value.toISOString().slice(0, 10);
  if (format === "datetime") {
    // v0 writes minutes only; anything finer is kept whole rather than cut off.
    if (value.getUTCSeconds() !== 0 || value.getUTCMilliseconds() !== 0) return value.toISOString();
    return `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}T${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}`;
  }
  return value.toISOString();
}

/**
 * Converts one frontmatter value to what the Graft field expects and stores it
 * under `key`. Nothing is stored when the value is absent and has no default.
 */
function convertInto(
  out: Record<string, unknown>,
  key: string,
  spec: ImportedField,
  value: unknown,
  ctx: ConvertContext,
): void {
  let current = value;
  if (current === undefined || current === null) {
    if (spec.default === undefined) {
      if (current !== undefined) out[key] = current;
      return;
    }
    current = structuredClone(spec.default.value);
  }
  const type = spec.type;
  switch (type.kind) {
    case "string":
      out[key] =
        current instanceof Date
          ? dateText(
              current,
              type.format === "date" || type.format === "datetime" ? type.format : undefined,
            )
          : current;
      return;
    case "reference":
      out[key] =
        typeof current === "string" ? (ctx.slugs.get(type.to)?.get(current) ?? current) : current;
      return;
    case "array": {
      if (!Array.isArray(current)) {
        out[key] = current;
        return;
      }
      const items: Record<string, unknown> = {};
      current.forEach((item, i) => convertInto(items, String(i), type.of, item, ctx));
      out[key] = current.map((_, i) => items[String(i)]);
      return;
    }
    case "object":
      out[key] = isRecord(current) ? convertRecord(type.fields, current, ctx) : current;
      return;
    default:
      out[key] = current instanceof Date ? current.toISOString() : current;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Date)
  );
}

function convertRecord(
  fields: Record<string, ImportedField>,
  data: Record<string, unknown>,
  ctx: ConvertContext,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    const spec = fields[key];
    // Keys the schema does not name are kept, as v0 keeps them on save.
    if (spec) {
      convertInto(out, key, spec, value, ctx);
      // A nullable v0 field is optional in Graft, which leaves it out rather than storing null.
      if (out[key] === null && spec.optional) delete out[key];
    } else out[key] = value instanceof Date ? value.toISOString() : value;
  }
  for (const [key, spec] of Object.entries(fields)) {
    if (!(key in out)) convertInto(out, key, spec, undefined, ctx);
  }
  return out;
}

/* ---- the v0 project ------------------------------------------------------- */

export const V0_CONTENT_DIR = ".v0-cms";
const V0_CONFIG_FILENAMES = [
  "v0-cms.config.ts",
  "v0-cms.config.mts",
  "v0-cms.config.js",
  "v0-cms.config.mjs",
];

interface V0CollectionConfig {
  label?: unknown;
  schema?: unknown;
}

async function loadV0Config(
  projectDir: string,
): Promise<{ path: string; collections: Record<string, V0CollectionConfig> } | undefined> {
  const name = V0_CONFIG_FILENAMES.find((candidate) => existsSync(join(projectDir, candidate)));
  if (name === undefined) return undefined;
  const path = join(projectDir, name);
  let mod: Record<string, unknown>;
  try {
    const jiti = createJiti(path, { moduleCache: false });
    mod = (await jiti.import(path)) as Record<string, unknown>;
  } catch (error) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `Could not load ${name}: ${error instanceof Error ? error.message : String(error)}`,
      fix: "Install the v0 project's dependencies (npm install) so its config can import zod and v0-cms, then run the import again.",
      details: { path },
    });
  }
  const config = (mod.default ?? mod) as { collections?: unknown };
  if (!isRecord(config.collections)) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `${name} has no \`collections\` to import.`,
      fix: "Export the config with `export default defineConfig({ collections: { ... } })`, as v0 CMS expects.",
      details: { path },
    });
  }
  return { path, collections: config.collections as Record<string, V0CollectionConfig> };
}

function listDirs(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => entry.name)
    .sort();
}

function listEntries(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(md|mdx|markdown)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

/* ---- planning ------------------------------------------------------------- */

/** Read the v0 project and decide every file the import would write. Writes nothing. */
export async function planImport(targetDir: string): Promise<ImportPlan> {
  const projectDir = resolve(targetDir);
  const contentRoot = join(projectDir, V0_CONTENT_DIR);

  for (const name of CONFIG_FILENAMES) {
    if (existsSync(join(projectDir, name))) {
      throw new GraftError({
        code: "ALREADY_INITIALIZED",
        message: `${name} already exists in ${projectDir}.`,
        fix: "Import into a v0 project that has no Graft config yet. To start over, move graft.config.ts and content/ aside and run the import again.",
      });
    }
  }

  const config = await loadV0Config(projectDir);
  if (!existsSync(contentRoot) && config === undefined) {
    throw new GraftError({
      code: "CONTENT_DIR_NOT_FOUND",
      message: `No ${V0_CONTENT_DIR}/ folder or v0-cms.config.ts in ${projectDir}.`,
      fix: "Run the import from the root of the v0 project, the folder that holds .v0-cms/, or pass that folder: `graft import v0-cms <dir>`.",
    });
  }

  const warnings: string[] = [];
  const problems: ImportProblem[] = [];
  const sources = new Set([...listDirs(contentRoot), ...Object.keys(config?.collections ?? {})]);
  const collections: ImportedCollection[] = [];
  const names = new Map<string, string>();

  for (const source of [...sources].sort()) {
    const name = toSlug(source);
    if (name === "") {
      problems.push({
        file: join(V0_CONTENT_DIR, source),
        message: "Has no letters or digits to name a collection after, so it was skipped.",
      });
      continue;
    }
    const clash = names.get(name);
    if (clash !== undefined) {
      throw new GraftError({
        code: "INPUT_VALIDATION_FAILED",
        message: `The v0 collections "${clash}" and "${source}" would both become the Graft collection "${name}".`,
        fix: `Rename one of the two folders under ${V0_CONTENT_DIR}/ (and its key in v0-cms.config.ts), then run the import again.`,
      });
    }
    names.set(name, source);

    const declared = config?.collections[source];
    let fields = V0_DEFAULT_FIELDS;
    if (declared !== undefined) {
      const schema = declared.schema;
      const shape =
        isZod(schema) && schema._zod.def.type === "object" ? schema._zod.def.shape : undefined;
      if (isRecord(shape)) {
        fields = describeZodShape(shape, source, warnings);
      } else {
        warnings.push(`${source}: its schema is not a z.object(), so it uses v0's default fields.`);
      }
    }
    collections.push({
      name,
      source,
      ...(declared !== undefined && typeof declared.label === "string"
        ? { label: declared.label }
        : {}),
      fromConfig: declared !== undefined,
      fields,
    });
  }

  // Slugs first, across every collection, so a reference can be rewritten to
  // an entry that was renamed in a collection read later.
  const ctx: ConvertContext = { slugs: new Map() };
  const renamed: ImportPlan["renamed"] = [];
  const entriesOf = new Map<string, Array<{ file: string; slug: string }>>();
  for (const collection of collections) {
    const seen = new Map<string, string>();
    const slugMap = new Map<string, string>();
    const entries: Array<{ file: string; slug: string }> = [];
    for (const file of listEntries(join(contentRoot, collection.source))) {
      const original = file.replace(/\.(md|mdx|markdown)$/i, "");
      const slug = toSlug(original);
      const rel = join(V0_CONTENT_DIR, collection.source, file);
      if (slug === "") {
        problems.push({
          file: rel,
          message: "Its file name has no letters or digits to make a slug from, so it was skipped.",
        });
        continue;
      }
      const clash = seen.get(slug);
      if (clash !== undefined) {
        throw new GraftError({
          code: "INPUT_VALIDATION_FAILED",
          message: `${rel} and ${join(V0_CONTENT_DIR, collection.source, clash)} would both get the slug "${slug}".`,
          fix: "Rename one of the two files, then run the import again. Graft slugs are lowercase words joined by hyphens.",
        });
      }
      seen.set(slug, file);
      if (slug !== original) {
        slugMap.set(original, slug);
        renamed.push({ collection: collection.name, from: original, to: slug });
      }
      entries.push({ file, slug });
    }
    ctx.slugs.set(collection.source, slugMap);
    entriesOf.set(collection.name, entries);
  }
  // A reference names the v0 collection key; point it at the Graft name.
  for (const collection of collections) retarget(collection.fields, names);

  const documents: ImportedDocument[] = [];
  const converted: string[] = [];
  const graftCollections: Record<string, ReturnType<typeof defineCollection>> = {};
  for (const collection of collections) {
    const graft = defineCollection({
      name: collection.name,
      fields: Object.fromEntries(
        Object.entries(collection.fields).map(([key, spec]) => [key, toGraftField(spec)]),
      ),
    });
    graftCollections[collection.name] = graft;
    for (const { file, slug } of entriesOf.get(collection.name) ?? []) {
      const from = join(V0_CONTENT_DIR, collection.source, file);
      const to = join("content", collection.name, `${slug}.mdx`);
      let parsed: { data: Record<string, unknown>; content: string };
      try {
        parsed = readFrontmatter(readFileSync(join(projectDir, from), "utf8"), from);
      } catch (error) {
        problems.push({
          file: from,
          message: `Its frontmatter could not be read: ${error instanceof Error ? error.message : String(error)}`,
        });
        continue;
      }
      const frontmatter = convertRecord(
        collection.fields,
        parsed.data,
        referenceContext(ctx, names),
      );

      const body = markdownToMdx(parsed.content);
      if (body.converted) converted.push(to);
      if (body.removedComments > 0) {
        warnings.push(
          `${to}: removed ${body.removedComments} HTML comment(s), which MDX cannot hold.`,
        );
      }
      for (const remaining of body.remainingProblems) {
        problems.push({ file: to, message: `The body is not valid MDX yet: ${remaining}` });
      }

      const result = graft.schema.safeParse(frontmatter);
      if (!result.success) {
        for (const issue of result.error.issues) {
          const at = issue.path.length > 0 ? issue.path.join(".") : "frontmatter";
          problems.push({ file: to, message: `${at}: ${issue.message}` });
        }
      }

      documents.push({ collection: collection.name, slug, from, to, frontmatter, body: body.mdx });
    }
  }

  problems.push(...(await setProblems(documents, graftCollections)));

  const files: Record<string, string> = {
    "graft.config.ts": configSource(collections),
    [join("graft", "index.ts")]: barrelSource([]),
    [join("graft", COLLECTIONS_BARREL_FILE)]: collectionsBarrelSource([]),
  };
  if (!existsSync(join(projectDir, "llms.txt"))) files["llms.txt"] = llmsTemplate("static");
  const gitignore = gitignoreSource(projectDir);
  if (gitignore !== undefined) files[".gitignore"] = gitignore;
  for (const doc of documents) {
    files[doc.to] = writeFrontmatter(doc.body, doc.frontmatter);
  }
  for (const collection of collections) {
    if ((entriesOf.get(collection.name) ?? []).length === 0) {
      files[join("content", collection.name, ".gitkeep")] = "";
    }
  }

  refuseOverwrites(projectDir, files);
  return { projectDir, collections, documents, renamed, converted, warnings, problems, files };
}

/**
 * What only shows across documents: a frontmatter `slug` that Graft would use
 * in place of the file name, and references to entries that do not exist.
 */
async function setProblems(
  documents: ImportedDocument[],
  collections: Record<string, ReturnType<typeof defineCollection>>,
): Promise<ImportProblem[]> {
  const problems: ImportProblem[] = [];
  const owner = new Map<string, string>();
  const docs = documents.map((doc) => {
    const override = doc.frontmatter.slug;
    const slug = typeof override === "string" && override.length > 0 ? override : doc.slug;
    if (slug !== doc.slug) {
      problems.push({
        file: doc.to,
        message: SLUG_RE.test(slug)
          ? `slug: Graft names this document "${slug}" from its frontmatter, not "${doc.slug}" from its file name. Remove the slug field or rename the file to match.`
          : `slug: "${slug}" is not a Graft slug (lowercase words joined by hyphens), and Graft uses it in place of the file name.`,
      });
    }
    const key = `${doc.collection}/${slug}`;
    const first = owner.get(key);
    if (first !== undefined) {
      problems.push({ file: doc.to, message: `Its slug "${slug}" is also used by ${first}.` });
    } else owner.set(key, doc.to);
    return { collection: doc.collection, slug, data: doc.frontmatter, sourcePath: doc.to };
  });
  const { findBrokenReferences } = await import("@usegraft/core/compiler/static");
  for (const broken of findBrokenReferences(docs, collections)) {
    problems.push({
      file: broken.sourcePath,
      message: `${broken.field}: no ${broken.to} entry has the slug "${broken.slug}".`,
    });
  }
  return problems;
}

/** Files the import would replace. The .gitignore is extended, never replaced. */
function refuseOverwrites(projectDir: string, files: Record<string, string>): void {
  const taken = Object.entries(files)
    .filter(([rel]) => rel !== ".gitignore")
    .filter(([rel, body]) => {
      const abs = join(projectDir, rel);
      return existsSync(abs) && readFileSync(abs, "utf8") !== body;
    })
    .map(([rel]) => rel)
    .sort();
  if (taken.length === 0) return;
  throw new GraftError({
    code: "INPUT_VALIDATION_FAILED",
    message: `The import would replace ${taken.length} file(s) that already exist: ${taken.join(", ")}`,
    fix: "Move or delete those files, then run the import again. Nothing was written.",
    details: { files: taken },
  });
}

/** References are keyed by v0 collection name while converting values. */
function referenceContext(ctx: ConvertContext, names: Map<string, string>): ConvertContext {
  const slugs = new Map<string, Map<string, string>>();
  for (const [graftName, source] of names) {
    const map = ctx.slugs.get(source);
    if (map !== undefined) slugs.set(graftName, map);
  }
  return { slugs };
}

function retarget(fields: Record<string, ImportedField>, names: Map<string, string>): void {
  const graftNameOf = new Map([...names].map(([graftName, source]) => [source, graftName]));
  const walk = (spec: ImportedField) => {
    const type = spec.type;
    if (type.kind === "reference") type.to = graftNameOf.get(type.to) ?? toSlug(type.to);
    else if (type.kind === "array") walk(type.of);
    else if (type.kind === "object") for (const inner of Object.values(type.fields)) walk(inner);
  };
  for (const spec of Object.values(fields)) walk(spec);
}

function gitignoreSource(projectDir: string): string | undefined {
  const path = join(projectDir, ".gitignore");
  if (!existsSync(path)) return GITIGNORE_TEMPLATE;
  const current = readFileSync(path, "utf8");
  if (/^\/?\.graft\/?$/m.test(current)) return undefined;
  return `${current.replace(/\n*$/, "\n")}\n${GITIGNORE_TEMPLATE}`;
}

function configSource(collections: ImportedCollection[]): string {
  const ids = collectionIdentifiers(collections.map((collection) => collection.name));
  const idOf = (name: string) => ids.get(name) ?? name;
  const blocks = collections.map((collection) => {
    const description = `${collection.label ?? collection.source}, imported from ${V0_CONTENT_DIR}/${collection.source}.`;
    const lines = Object.entries(collection.fields).map(
      ([key, spec]) => `    ${keySource(key)}: ${fieldSource(spec)},`,
    );
    return `export const ${idOf(collection.name)} = defineCollection({
  name: ${q(collection.name)},
  description: ${q(description)},
  fields: {
${lines.join("\n")}
  },
});`;
  });
  const record = collections
    .map((collection) => {
      const id = idOf(collection.name);
      return collection.name === id ? id : `${q(collection.name)}: ${id}`;
    })
    .join(", ");

  return `/**
 * The schema for this project, imported from v0 CMS by \`graft import v0-cms\`.
 * Agents: this is the single source of truth for what content exists.
 * Add fields here, then author documents in content/<collection>/<slug>.mdx.
 */
import { defineCollection, field, mergePrimitives } from "@usegraft/core";
import * as primitives from "./graft";

// The content index compiles to .graft/index.db: no database, no env vars.
export const index = "static";

${blocks.join("\n\n")}

export const { collections, functions } = mergePrimitives([
  { collections: { ${record} } },
  primitives,
]);
`;
}

/* ---- writing -------------------------------------------------------------- */

export interface ImportResult {
  projectDir: string;
  dryRun: boolean;
  collections: Array<{ name: string; from: string; documents: number; fromConfig: boolean }>;
  /** Files written (or that would be), relative to the project. */
  files: string[];
  renamed: ImportPlan["renamed"];
  converted: string[];
  warnings: string[];
  problems: ImportProblem[];
}

export async function importV0Command(options: {
  targetDir: string;
  dryRun?: boolean;
}): Promise<ImportResult> {
  const plan = await planImport(options.targetDir);
  const dryRun = options.dryRun ?? false;
  if (!dryRun) {
    for (const [rel, body] of Object.entries(plan.files)) {
      const abs = join(plan.projectDir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, body, "utf8");
    }
  }
  return {
    projectDir: plan.projectDir,
    dryRun,
    collections: plan.collections.map((collection) => ({
      name: collection.name,
      from: relative(plan.projectDir, join(plan.projectDir, V0_CONTENT_DIR, collection.source)),
      documents: plan.documents.filter((doc) => doc.collection === collection.name).length,
      fromConfig: collection.fromConfig,
    })),
    files: Object.keys(plan.files).sort(),
    renamed: plan.renamed,
    converted: plan.converted,
    warnings: plan.warnings,
    problems: plan.problems,
  };
}

export { SLUG_RE as IMPORT_SLUG_RE };
