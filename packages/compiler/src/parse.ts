/**
 * Parse + validate a single authored document.
 *
 * Pure (no fs, no DB): frontmatter is parsed, validated against the collection's Zod
 * schema, and normalized into a row ready for projection. Validation failures throw a
 * GraftError carrying an agent-actionable `fix`.
 */
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { GraftError } from "@usegraft/contracts";
import type { AnyCollection } from "@usegraft/core";
import { readFrontmatter } from "@usegraft/mdx-safety/frontmatter";

/** Kebab-case: URL-safe, unambiguous in paths, and stable as a primary-key part. */
/** URL-safe kebab-case: the only shape a slug may take. */
export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** One asset reference found in a document's frontmatter. */
export interface DocAsset {
  /** The field the reference came from. */
  field: string;
  /** Key of the binary in the asset store. */
  key: string;
  alt?: string;
}

export interface ProjectedDoc {
  collection: string;
  slug: string;
  data: Record<string, unknown>;
  body: string;
  contentHash: string;
  sourcePath: string;
  /** Asset references indexed from `asset` fields (validated by the schema). */
  assets: DocAsset[];
}

/** The text a top-level frontmatter key was written as, before YAML read it. */
function writtenAs(raw: string, path: readonly PropertyKey[]): string | undefined {
  if (path.length !== 1 || typeof path[0] !== "string") return undefined;
  const key = path[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${key}:[ \\t]*(\\S[^#\\r\\n]*?)[ \\t]*(?:#.*)?$`, "m").exec(raw)?.[1];
}

/**
 * What to write instead, for the two date mistakes a schema message alone does
 * not explain: YAML reads an unquoted date as a Date, which a string field
 * refuses, and a datetime field wants a full ISO timestamp. The quoted value is
 * the text as written, so quoting it changes nothing else.
 */
function dateHint(
  raw: string,
  frontmatter: unknown,
  path: readonly PropertyKey[],
  message: string,
): string | undefined {
  const value = valueAt(frontmatter, path);
  if (value instanceof Date && !Number.isNaN(value.getTime()) && /expected string/.test(message)) {
    const iso = value.toISOString().replace(".000Z", "Z");
    const text = writtenAs(raw, path) ?? iso;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
    return `YAML read the unquoted value as a date: put it in quotes, as "${text}"${
      dateOnly ? `, or "${iso}" if the field takes a date and time` : ""
    }`;
  }
  if (typeof value === "string" && /ISO datetime/.test(message)) {
    return `write a quoted UTC timestamp such as "2026-01-15T09:00:00Z"`;
  }
  return undefined;
}

/** What YAML parsing produces: the values frontmatter can hold. */
type YamlValue =
  | string
  | number
  | boolean
  | null
  | Date
  | YamlValue[]
  | { [key: string]: YamlValue };

/** The value at a path through parsed frontmatter, or undefined. */
function valueAt(frontmatter: unknown, path: readonly PropertyKey[]): YamlValue | undefined {
  let value = frontmatter;
  for (const key of path) {
    if (!value || typeof value !== "object") return undefined;
    // SAFETY: checked to be a non-null object on the line above.
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  // SAFETY: frontmatter comes from the YAML parser, so every value in it is a YAML value.
  return value as YamlValue | undefined;
}

/**
 * A value that YAML would read as a comment: `#` right after `key: ` or a list
 * dash, running to the end of the line. Group 1 is everything before it.
 */
const UNQUOTED_HASH =
  /^([ \t]*(?:(?:-[ \t]+)+(?:[^\s#:'"-][^:\r\n]*:[ \t]+)?|[^\s#:'"-][^:\r\n]*:[ \t]+))(#[^\s#]+)[ \t]*$/gm;

/**
 * YAML reads an unquoted `#` as the start of a comment, so `accent: #3b82f6`
 * (or `- #fff` in a list) arrives as null and the schema says only "expected
 * string". To say what was written at that exact path, read the frontmatter
 * again with each such value quoted, and look at the same path.
 */
function commentHint(
  raw: string,
  frontmatter: unknown,
  path: readonly PropertyKey[],
): string | undefined {
  if (path.length === 0 || valueAt(frontmatter, path) !== null) return undefined;
  const quoted = raw.replace(
    UNQUOTED_HASH,
    (_line, before: string, value: string) => `${before}${JSON.stringify(value)}`,
  );
  let written: unknown;
  try {
    written = valueAt(readFrontmatter(quoted, "").data, path);
  } catch {
    return undefined;
  }
  return typeof written === "string" && written.startsWith("#")
    ? `YAML read the unquoted # as the start of a comment: put it in quotes, as "${written}"`
    : undefined;
}

export function parseDocument(
  raw: string,
  collection: AnyCollection,
  sourcePath: string,
): ProjectedDoc {
  const { data: frontmatter, content } = readFrontmatter(raw, sourcePath);

  const result = collection.schema.safeParse(frontmatter);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => {
        const hint =
          dateHint(raw, frontmatter, issue.path, issue.message) ??
          commentHint(raw, frontmatter, issue.path);
        return `${issue.path.join(".") || "(root)"}: ${issue.message}${hint ? ` (${hint})` : ""}`;
      })
      .join("; ");
    throw new GraftError({
      code: "SCHEMA_VALIDATION_FAILED",
      message: `${sourcePath} does not match collection "${collection.name}"`,
      fix: `Update the frontmatter to satisfy the "${collection.name}" schema — ${issues}`,
      details: { sourcePath, issues: result.error.issues },
    });
  }

  const slugValue = (frontmatter as Record<string, unknown>).slug;
  const slug =
    typeof slugValue === "string" && slugValue.length > 0
      ? slugValue
      : basename(sourcePath).replace(/\.mdx?$/, "");

  if (!SLUG_RE.test(slug)) {
    throw new GraftError({
      code: "INVALID_SLUG",
      message: `Slug "${slug}" (${sourcePath}) is not URL-safe`,
      fix: `Slugs must be kebab-case: lowercase letters, digits, and single hyphens (e.g. "getting-started"). Set a valid \`slug\` in frontmatter or rename the file.`,
      details: { slug, sourcePath, pattern: SLUG_RE.source },
    });
  }

  const data = result.data as Record<string, unknown>;

  return {
    collection: collection.name,
    slug,
    data,
    body: content.trim(),
    contentHash: createHash("sha256").update(raw).digest("hex"),
    sourcePath,
    assets: collectAssets(collection, data),
  };
}

/** Pull every populated `asset` field out of validated frontmatter. */
function collectAssets(collection: AnyCollection, data: Record<string, unknown>): DocAsset[] {
  const assets: DocAsset[] = [];
  for (const [name, definition] of Object.entries(collection.fields)) {
    if ((definition as { type?: string }).type !== "asset") continue;
    const value = data[name];
    if (value === undefined || value === null) continue;
    const ref = value as { key: string; alt?: string };
    assets.push({ field: name, key: ref.key, ...(ref.alt !== undefined && { alt: ref.alt }) });
  }
  return assets;
}
