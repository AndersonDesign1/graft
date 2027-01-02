/**
 * Integration: `graft migrate` runs content + data migrations against a live
 * database (opt-in). Run with: RUN_INTEGRATION=1 and DATABASE_URL set
 * (repo-root .env is auto-loaded).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDb, type DbHandle } from "@usegraft/core/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { migrateCommand } from "./commands/migrate";

const here = fileURLToPath(new URL(".", import.meta.url));

try {
  process.loadEnvFile(resolve(here, "../../../.env"));
} catch {
  /* no .env present */
}

const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TEST_TIMEOUT = 60_000;
const BRANCH = "cli-migrate-it";
// Inside the package so the project's @usegraft/* imports resolve.
const projectDir = resolve(here, "../.test-tmp/migrate-project");

const CONFIG = `
import { defineCollection, field } from "@usegraft/core";

export const pages = defineCollection({
  name: "pages",
  fields: { title: field.string(), description: field.string() },
});

export const submissions = defineCollection({
  name: "submissions",
  authority: "db-authoritative",
  fields: { email: field.string() },
});

export const collections = { pages, submissions };
`;

const CONTENT_MIGRATION = `
import { defineContentMigration } from "@usegraft/core/migrations";
import { pages } from "../graft.config";

export default defineContentMigration({
  collection: pages,
  description: "Backfill description from the title",
  transform: ({ data }) => ({
    data: { ...(data as { title: string }), description: (data.description as string | undefined) ?? \`About \${data.title}\` },
  }),
});
`;

const DATA_MIGRATION = `
import { defineDataMigration } from "@usegraft/core";
import { submissions } from "../graft.config";

export default defineDataMigration({
  collection: submissions,
  description: "Lowercase emails",
  transform: ({ data }) => ({ email: (data.email as string).toLowerCase() }),
});
`;

describe.skipIf(!runIntegration)("graft migrate end to end", () => {
  let handle: DbHandle;

  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    handle = createDb(process.env.DATABASE_URL as string);
    for (const table of ["content_index", "compilations", "data_records", "migrations_applied"]) {
      await handle.sql.unsafe(`delete from ${table} where branch_id = '${BRANCH}'`);
    }

    rmSync(projectDir, { recursive: true, force: true });
    mkdirSync(join(projectDir, "content", "pages"), { recursive: true });
    mkdirSync(join(projectDir, "migrations"), { recursive: true });
    writeFileSync(join(projectDir, "graft.config.ts"), CONFIG);
    writeFileSync(join(projectDir, "content", "pages", "home.mdx"), "---\ntitle: Home\n---\nHi");
    writeFileSync(join(projectDir, "migrations", "0001-pages-description.ts"), CONTENT_MIGRATION);
    writeFileSync(join(projectDir, "migrations", "0002-lowercase-emails.ts"), DATA_MIGRATION);

    await handle.db.insert((await import("@usegraft/core/db")).dataRecords).values({
      branchId: BRANCH,
      collection: "submissions",
      data: { email: "ADA@Example.com" },
    });
  }, TEST_TIMEOUT);

  afterAll(async () => {
    vi.restoreAllMocks();
    for (const table of ["content_index", "compilations", "data_records", "migrations_applied"]) {
      await handle.sql.unsafe(`delete from ${table} where branch_id = '${BRANCH}'`);
    }
    await handle.close();
    rmSync(projectDir, { recursive: true, force: true });
  }, TEST_TIMEOUT);

  it(
    "dry-run reports both pending migrations and writes nothing",
    async () => {
      const result = await migrateCommand({ cwd: projectDir, branchId: BRANCH });
      expect(result.didApply).toBe(false);
      expect(result.pending.map((p) => p.id)).toEqual([
        "0001-pages-description",
        "0002-lowercase-emails",
      ]);

      expect(readFileSync(join(projectDir, "content", "pages", "home.mdx"), "utf8")).toContain(
        "title: Home",
      );
      const ledger = await handle.sql`
        select * from migrations_applied where branch_id = ${BRANCH}
      `;
      expect(ledger).toHaveLength(0);
    },
    TEST_TIMEOUT,
  );

  it(
    "--apply rewrites files, compiles, updates rows, and records the ledger",
    async () => {
      const result = await migrateCommand({ cwd: projectDir, branchId: BRANCH, apply: true });
      expect(result.didApply).toBe(true);
      expect(result.pending).toHaveLength(2);
      // --json prints this: what changed, not the old text of every file.
      expect(JSON.stringify(result)).not.toContain("title: Home");

      // Content: the file gained the backfilled field…
      const home = readFileSync(join(projectDir, "content", "pages", "home.mdx"), "utf8");
      expect(home).toContain("description: About Home");
      // …and the compiled index followed.
      const indexed = await handle.sql`
        select data->>'description' as description from content_index
        where branch_id = ${BRANCH} and slug = 'home'
      `;
      expect(indexed[0]?.description).toBe("About Home");

      // Data: the row was normalized.
      const rows = await handle.sql`
        select data->>'email' as email from data_records where branch_id = ${BRANCH}
      `;
      expect(rows[0]?.email).toBe("ada@example.com");

      // Ledger: both recorded.
      const ledger = await handle.sql`
        select migration_id, kind from migrations_applied
        where branch_id = ${BRANCH} order by migration_id
      `;
      expect(ledger.map((r) => `${r.migration_id}:${r.kind}`)).toEqual([
        "0001-pages-description:content",
        "0002-lowercase-emails:data",
      ]);
    },
    TEST_TIMEOUT,
  );

  it(
    "a rerun finds nothing pending",
    async () => {
      const result = await migrateCommand({ cwd: projectDir, branchId: BRANCH, apply: true });
      expect(result.pending).toEqual([]);
      expect(result.applied).toEqual(["0001-pages-description", "0002-lowercase-emails"]);
    },
    TEST_TIMEOUT,
  );

  it(
    "two concurrent --apply runs apply each migration once",
    async () => {
      // Back to the pre-migration state: original file, uppercase row, empty ledger.
      await handle.sql`delete from migrations_applied where branch_id = ${BRANCH}`;
      await handle.sql`
        update data_records set data = '{"email":"ADA@Example.com"}'::jsonb
        where branch_id = ${BRANCH}
      `;
      writeFileSync(join(projectDir, "content", "pages", "home.mdx"), "---\ntitle: Home\n---\nHi");
      rmSync(join(projectDir, "migrations", "0001-pages-description.applied"));

      // Without the lock, both runs read an empty ledger, and the second fails
      // on the ledger's unique index after it has already run the migrations.
      const results = await Promise.all([
        migrateCommand({ cwd: projectDir, branchId: BRANCH, apply: true }),
        migrateCommand({ cwd: projectDir, branchId: BRANCH, apply: true }),
      ]);
      expect(results.map((r) => r.pending.length).sort()).toEqual([0, 2]);
      const waited = results.find((r) => r.pending.length === 0);
      expect(waited?.applied).toEqual(["0001-pages-description", "0002-lowercase-emails"]);

      const ledger = await handle.sql`
        select migration_id from migrations_applied
        where branch_id = ${BRANCH} order by migration_id
      `;
      expect(ledger.map((r) => r.migration_id)).toEqual([
        "0001-pages-description",
        "0002-lowercase-emails",
      ]);
    },
    TEST_TIMEOUT,
  );

  describe("a content migration that must run once, like a price change", () => {
    const priced = resolve(here, "../.test-tmp/migrate-prices");
    const file = (path: string) => join(priced, path);
    const cents = () =>
      Number(/cents: (\d+)/.exec(readFileSync(file("content/products/hat.mdx"), "utf8"))?.[1]);
    const branches = [`${BRANCH}-staging`, `${BRANCH}-production`];
    const cleanup = async () => {
      for (const branch of branches) {
        for (const table of ["content_index", "compilations", "migrations_applied"]) {
          await handle.sql`delete from ${handle.sql(table)} where branch_id = ${branch}`;
        }
      }
      rmSync(priced, { recursive: true, force: true });
    };
    const apply = (branchId?: string) => migrateCommand({ cwd: priced, branchId, apply: true });

    beforeEach(async () => {
      await cleanup();
      for (const dir of ["content/products", "content/categories", "migrations"]) {
        mkdirSync(file(dir), { recursive: true });
      }
      writeFileSync(
        file("graft.config.ts"),
        `import { defineCollection, field } from "@usegraft/core";
export const products = defineCollection({ name: "products", fields: { cents: field.number(), category: field.reference({ to: "categories" }) } });
export const categories = defineCollection({ name: "categories", fields: { title: field.string() } });
export const collections = { products, categories };
`,
      );
      writeFileSync(
        file("migrations/0001-cents.ts"),
        `import { defineContentMigration } from "@usegraft/core/migrations";
import { products } from "../graft.config";
export default defineContentMigration({ collection: products, description: "Prices in cents", transform: ({ data }) => ({ data: { ...data, cents: Number(data.cents) * 100 } }) });
`,
      );
      writeFileSync(file("content/products/hat.mdx"), "---\ncents: 12\ncategory: hats\n---\n");
      writeFileSync(file("content/categories/hats.mdx"), "---\ntitle: Hats\n---\n");
    });
    afterAll(cleanup);

    it(
      "puts the files back when they don't compile, so a rerun starts from them",
      async () => {
        rmSync(file("content/categories/hats.mdx"));
        await expect(apply(branches[0])).rejects.toMatchObject({
          code: "CONTENT_REFERENCE_NOT_FOUND",
        });
        expect(cents()).toBe(12);
        expect(existsSync(file("migrations/0001-cents.applied"))).toBe(false);
        writeFileSync(file("content/categories/hats.mdx"), "---\ntitle: Hats\n---\n");
        await apply(branches[0]);
        expect(cents()).toBe(1200);
      },
      TEST_TIMEOUT,
    );

    it(
      "leaves files it already changed alone on another database",
      async () => {
        await apply(branches[0]);
        const second = await apply(branches[1]);
        expect(cents()).toBe(1200);
        expect(second.pending.map((p) => p.id)).toEqual(["0001-cents"]);
        const [row] = await handle.sql`select data->>'cents' as cents from content_index
          where branch_id = ${branches[1] ?? ""} and slug = 'hat'`;
        expect(row?.cents).toBe("1200");
      },
      TEST_TIMEOUT,
    );

    it(
      "marks a migration that was applied before markers existed",
      async () => {
        await apply(branches[0]);
        rmSync(file("migrations/0001-cents.applied"));
        await apply(branches[0]);
        await apply(branches[1]);
        expect(cents()).toBe(1200);
      },
      TEST_TIMEOUT,
    );
  });
});
