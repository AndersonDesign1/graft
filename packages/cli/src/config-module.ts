/**
 * A loaded graft.config module, checked and resolved into a ProjectConfig.
 *
 * Kept apart from config.ts, which finds the file and imports it with jiti,
 * so a host that bundles graft.config ahead of time (a Cloudflare Worker)
 * gets the same checks without a loader or a filesystem.
 */
import { dirname, resolve } from "node:path";
import { GraftError, STATIC_INDEX_DEFAULT_PATH } from "@usegraft/core/contracts";
import type { AnyCollection, AnyGraftFunction } from "@usegraft/core";
import type { ContentSource, MirrorConfig, ReviewRule } from "@usegraft/core/compiler";
import { DEFAULT_REVIEW_RULE } from "@usegraft/core/compiler/static";
import type { MdxTrust } from "@usegraft/core/mdx";

/** Where the content index lives: Postgres (DATABASE_URL) or a SQLite artifact. */
export type IndexConfig =
  | { driver: "postgres" }
  | { driver: "static"; /** Absolute artifact path. */ path: string };

export interface ProjectConfig {
  configPath: string;
  /** The project root — the directory holding graft.config. */
  projectDir: string;
  /** Absolute path to the content root. */
  contentDir: string;
  /** Absolute path to the migrations directory (may not exist yet). */
  migrationsDir: string;
  /** From the optional `index` export; defaults to { driver: "postgres" }. */
  index: IndexConfig;
  collections: Record<string, AnyCollection>;
  /**
   * Typed functions exported from graft.config (optional). Used by `graft mcp`
   * for list_functions / run_function. Empty when the project has none.
   */
  functions: Record<string, AnyGraftFunction>;
  /**
   * From the optional `mdxTrust` export; defaults to "restricted". Governs what
   * `graft compile` accepts in an authored body, and matches MdxBody's own
   * default so a document that compiles is a document that renders.
   */
  mdxTrust: MdxTrust;
  /**
   * From the optional `approvalPolicy` export; defaults to "none". Governs who
   * must approve mutations at the POST /api/fn surface.
   *
   * It lives here rather than in an env var on purpose. This is the setting
   * that turns off the human gate on irreversible work — `deleteRecord` hard-
   * deletes rows and the asset store keeps no history — and a dashboard
   * variable is invisible to review. In graft.config.ts it appears in a diff.
   */
  approvalPolicy: ApprovalPolicy;
  /**
   * From the optional `content` export; defaults to { source: "git" }. Where
   * authored content is authoritative: the files in git, or the published
   * revisions in Postgres, with files as a checkout.
   */
  content: ContentConfig;
}

export interface ContentConfig {
  source: ContentSource;
  /**
   * Git-sourced projects hosted on GitHub: which publishes go through a pull
   * request even for an editor. On by default (deletions, and changes over
   * 200 lines); `false` turns it off.
   */
  review: ReviewRule | false;
  /** Database-sourced projects: copy what is published into git. Off when absent. */
  mirror?: MirrorConfig;
}

/** Who must approve mutations. See ProjectConfig.approvalPolicy. */
export type ApprovalPolicy = "none" | "human" | "unattended";

function isCollection(value: unknown): value is AnyCollection {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AnyCollection).name === "string" &&
    typeof (value as AnyCollection).describe === "function" &&
    "schema" in value
  );
}

function isFunction(value: unknown): value is AnyGraftFunction {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as AnyGraftFunction).name === "string" &&
    typeof (value as AnyGraftFunction).describe === "function" &&
    typeof (value as AnyGraftFunction).handler === "function" &&
    "schema" in value
  );
}

/**
 * Check a graft.config module's exports and resolve its paths against the
 * directory that holds `configPath`. Throws CONFIG_INVALID, naming the
 * export, for anything it cannot use.
 */
export function configFromModule(mod: Record<string, unknown>, configPath: string): ProjectConfig {
  const collections = mod.collections;
  if (typeof collections !== "object" || collections === null || Array.isArray(collections)) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `${configPath} does not export a \`collections\` record.`,
      fix: 'Add `export const collections = { … }` where each value is a defineCollection result from "@usegraft/core".',
    });
  }
  const entries = Object.entries(collections as Record<string, unknown>);
  if (entries.length === 0) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `${configPath} exports an empty \`collections\` record.`,
      fix: "Define at least one collection with defineCollection and include it in the exported `collections`.",
    });
  }
  for (const [key, value] of entries) {
    if (!isCollection(value)) {
      throw new GraftError({
        code: "CONFIG_INVALID",
        message: `collections.${key} in ${configPath} is not a collection.`,
        fix: `Create it with defineCollection from "@usegraft/core" (it must have a name, a schema, and describe()).`,
        details: { key },
      });
    }
  }

  // functions are optional — content-only projects stay valid.
  let functions: Record<string, AnyGraftFunction> = {};
  if (mod.functions !== undefined) {
    if (
      typeof mod.functions !== "object" ||
      mod.functions === null ||
      Array.isArray(mod.functions)
    ) {
      throw new GraftError({
        code: "CONFIG_INVALID",
        message: `${configPath} exports \`functions\` but it is not a record.`,
        fix: "Export `functions` as a record of defineFunction results, e.g. `export const functions = { pageStats }`, or omit the export.",
      });
    }
    const fnEntries = Object.entries(mod.functions as Record<string, unknown>);
    for (const [key, value] of fnEntries) {
      if (!isFunction(value)) {
        throw new GraftError({
          code: "CONFIG_INVALID",
          message: `functions.${key} in ${configPath} is not a function.`,
          fix: `Create it with defineFunction from "@usegraft/core" (it must have a name, a schema, a handler, and describe()).`,
          details: { key },
        });
      }
    }
    functions = mod.functions as Record<string, AnyGraftFunction>;
  }

  const projectDir = dirname(configPath);
  const index = parseIndexConfig(mod.index, projectDir, configPath);
  assertStaticSupports(index, collections as Record<string, AnyCollection>, functions, configPath);
  const mdxTrust = parseMdxTrust(mod.mdxTrust, configPath);
  const approvalPolicy = parseApprovalPolicy(mod.approvalPolicy, configPath);
  const content = parseContentConfig(mod.content, index, configPath);
  const contentDirSetting = typeof mod.contentDir === "string" ? mod.contentDir : "content";
  const migrationsDirSetting =
    typeof mod.migrationsDir === "string" ? mod.migrationsDir : "migrations";
  return {
    configPath,
    projectDir,
    contentDir: resolve(projectDir, contentDirSetting),
    migrationsDir: resolve(projectDir, migrationsDirSetting),
    index,
    collections: collections as Record<string, AnyCollection>,
    functions,
    mdxTrust,
    approvalPolicy,
    content,
  };
}

/**
 * Read the optional `content` export. Refused rather than defaulted on an
 * unknown value: a typo that silently fell back to git would have Studio
 * writing files on a host where nothing commits them.
 */
function parseContentConfig(value: unknown, index: IndexConfig, configPath: string): ContentConfig {
  if (value === undefined) return { source: "git", review: { ...DEFAULT_REVIEW_RULE } };
  const record =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  const source = record?.source;
  if (source !== "git" && source !== "database") {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `${configPath} exports an invalid \`content\` setting.`,
      fix: 'Use `export const content = { source: "git" }` (the files in git are authoritative, the default) or `{ source: "database" }` (Postgres is authoritative and files are a checkout). Omit the export to keep the default.',
      details: { content: value },
    });
  }
  if (source === "database" && index.driver === "static") {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `${configPath} keeps content in the database but uses the static index, which has no database.`,
      fix: 'Remove `export const index = "static"` (Postgres is the default), set DATABASE_URL in .env, and run `graft db migrate`. Or keep the static index and use `content = { source: "git" }`.',
      details: { content: value, index: index.driver },
    });
  }
  const review = parseReviewRule(record?.review, configPath);
  const mirror = parseMirror(record?.mirror, source, configPath);
  return { source, review, ...(mirror ? { mirror } : {}) };
}

function invalidContent(
  configPath: string,
  setting: string,
  value: unknown,
  fix: string,
): GraftError {
  return new GraftError({
    code: "CONFIG_INVALID",
    message: `${configPath} exports an invalid \`content.${setting}\` setting.`,
    fix,
    details: { [setting]: value },
  });
}

function parseReviewRule(value: unknown, configPath: string): ReviewRule | false {
  if (value === undefined) return { ...DEFAULT_REVIEW_RULE };
  if (value === false) return false;
  const fix =
    "Use `review: { deletes?: boolean, collections?: string[], overLines?: number }`, or `review: false` to publish everything directly. Omit it for the default: deletions and changes over 200 lines open a pull request.";
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidContent(configPath, "review", value, fix);
  }
  const rule = value as Record<string, unknown>;
  const deletes = rule.deletes;
  const collections = rule.collections;
  const overLines = rule.overLines;
  if (
    (deletes !== undefined && typeof deletes !== "boolean") ||
    (collections !== undefined &&
      !(Array.isArray(collections) && collections.every((c) => typeof c === "string"))) ||
    (overLines !== undefined &&
      !(typeof overLines === "number" && Number.isInteger(overLines) && overLines >= 0))
  ) {
    throw invalidContent(configPath, "review", value, fix);
  }
  return {
    deletes: deletes ?? DEFAULT_REVIEW_RULE.deletes,
    overLines: overLines ?? DEFAULT_REVIEW_RULE.overLines,
    ...(collections ? { collections: collections as string[] } : {}),
  };
}

function parseMirror(
  value: unknown,
  source: ContentSource,
  configPath: string,
): MirrorConfig | undefined {
  if (value === undefined || value === false) return undefined;
  const fix =
    'Use `mirror: { mode: "batch" }` (commit on a schedule or when asked) or `{ mode: "each" }` (commit after every publish), with optional `via: "pull-request"` and, for batch, `everyMinutes` (1 to 10080, a week). GRAFT_GITHUB_REPO and a token or app say where.';
  if (source !== "database") {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `${configPath} mirrors content to git, but its content is already in git.`,
      fix: 'Remove `mirror`, or set `source: "database"` to keep content in the database and copy it into git.',
      details: { mirror: value },
    });
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidContent(configPath, "mirror", value, fix);
  }
  const mirror = value as Record<string, unknown>;
  if (mirror.mode !== "batch" && mirror.mode !== "each")
    throw invalidContent(configPath, "mirror", value, fix);
  if (mirror.via !== undefined && mirror.via !== "commit" && mirror.via !== "pull-request") {
    throw invalidContent(configPath, "mirror", value, fix);
  }
  const every = mirror.everyMinutes;
  // At most a week: far past that, Node's timer overflows and fires at once.
  if (
    every !== undefined &&
    !(typeof every === "number" && Number.isFinite(every) && every >= 1 && every <= 10_080)
  ) {
    throw invalidContent(configPath, "mirror", value, fix);
  }
  return {
    mode: mirror.mode,
    ...(mirror.via ? { via: mirror.via as "commit" | "pull-request" } : {}),
    ...(every !== undefined ? { everyMinutes: every as number } : {}),
  };
}

/**
 * Read the optional `mdxTrust` export. Anything other than the two known values
 * is refused rather than defaulted: a typo here would silently re-enable the
 * restriction someone was deliberately turning off, or the reverse.
 */
function parseMdxTrust(value: unknown, configPath: string): MdxTrust {
  if (value === undefined) return "restricted";
  if (value === "restricted" || value === "full") return value;
  throw new GraftError({
    code: "CONFIG_INVALID",
    message: `${configPath} exports \`mdxTrust\` as ${JSON.stringify(value)}, which is not "restricted" or "full".`,
    fix: 'Export `mdxTrust = "restricted"` (the default: `{…}` expressions and `import` are refused in authored bodies) or `mdxTrust = "full"` (every author has commit access, so code review is the control). Omit the export to keep the default.',
    details: { mdxTrust: value },
  });
}

/**
 * Read the optional `approvalPolicy` export. Refused rather than defaulted on
 * an unknown value, for the same reason as `mdxTrust`: a typo must not silently
 * pick a weaker policy than the one someone wrote down.
 */
function parseApprovalPolicy(value: unknown, configPath: string): ApprovalPolicy {
  if (value === undefined) return "none";
  if (value === "none" || value === "human" || value === "unattended") return value;
  throw new GraftError({
    code: "CONFIG_INVALID",
    message: `${configPath} exports \`approvalPolicy\` as ${JSON.stringify(value)}, which is not "none", "human" or "unattended".`,
    fix: 'Export `approvalPolicy = "none"` (the default: only `destructive` functions are gated), `"human"` (every mutation is gated), or `"unattended"` (nothing is gated, for a caller with no human behind it). Omit the export to keep the default.',
    details: { approvalPolicy: value },
  });
}

/**
 * The static/Postgres boundary, enforced where a project is loaded rather than
 * where it eventually breaks. Static mode indexes authored content only:
 * operational data (db-authoritative collections) and typed functions are
 * Postgres-tier by construction, so declaring them alongside a static index is
 * a project that cannot work — and the moment to teach the upgrade.
 */
function assertStaticSupports(
  index: IndexConfig,
  collections: Record<string, AnyCollection>,
  functions: Record<string, AnyGraftFunction>,
  configPath: string,
): void {
  if (index.driver !== "static") return;

  const dbCollections = Object.values(collections)
    .filter((collection) => collection.authority === "db-authoritative")
    .map((collection) => collection.name);
  const functionNames = Object.keys(functions);
  if (dbCollections.length === 0 && functionNames.length === 0) return;

  const needs = [
    dbCollections.length > 0
      ? `db-authoritative collection(s) ${dbCollections.map((n) => `"${n}"`).join(", ")}`
      : "",
    functionNames.length > 0
      ? `typed function(s) ${functionNames.map((n) => `"${n}"`).join(", ")}`
      : "",
  ].filter(Boolean);

  throw new GraftError({
    code: "NEEDS_DATABASE",
    message: `${configPath} uses the static index, but declares ${needs.join(" and ")}, and those live in Postgres, not in the compiled artifact.`,
    fix: 'Upgrade this project to the Postgres tier: set DATABASE_URL in .env, change graft.config to `export const index = "postgres"`, run `graft db migrate`, then `graft compile`. To stay service-free instead, remove the db-authoritative collections and functions (a `graft add` primitive that brought them can be deleted from graft/).',
    details: { dbCollections, functions: functionNames },
  });
}

function parseIndexConfig(value: unknown, projectDir: string, configPath: string): IndexConfig {
  if (value === undefined || value === "postgres") return { driver: "postgres" };
  if (value === "static") {
    return { driver: "static", path: resolve(projectDir, STATIC_INDEX_DEFAULT_PATH) };
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const driver = (value as { driver?: unknown }).driver;
    const path = (value as { path?: unknown }).path;
    if (driver === "postgres") return { driver: "postgres" };
    if (driver === "static" && (path === undefined || typeof path === "string")) {
      return { driver: "static", path: resolve(projectDir, path ?? STATIC_INDEX_DEFAULT_PATH) };
    }
  }
  throw new GraftError({
    code: "CONFIG_INVALID",
    message: `${configPath} exports an invalid \`index\` setting.`,
    fix: `Use \`export const index = "static"\` (SQLite artifact, zero services), \`"postgres"\` (DATABASE_URL, the default when omitted), or { driver: "static", path: "…" }.`,
    details: { index: value },
  });
}
