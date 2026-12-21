import { readMigrationFiles } from "drizzle-orm/migrator";
import { describe, expect, it } from "vitest";
import { BUNDLED_MIGRATIONS } from "./bundled-migrations";
import { migrationsFolder } from "./migrate";

describe("BUNDLED_MIGRATIONS", () => {
  it("is drizzle/ as drizzle's own migrator reads it", () => {
    const fromFolder = readMigrationFiles({ migrationsFolder: migrationsFolder() });
    expect(
      BUNDLED_MIGRATIONS.map(({ when, hash, statements }) => ({ when, hash, statements })),
    ).toEqual(
      fromFolder.map(({ folderMillis, hash, sql }) => ({
        when: folderMillis,
        hash,
        statements: sql,
      })),
    );
  });
});
