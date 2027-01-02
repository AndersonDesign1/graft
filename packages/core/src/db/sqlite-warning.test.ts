import { afterEach, describe, expect, it } from "vitest";
import { withoutSqliteWarning } from "./sqlite-warning";

const seen: string[] = [];
const record = (warning: Error) => seen.push(`${warning.name}: ${warning.message}`);

afterEach(() => {
  process.off("warning", record);
  seen.length = 0;
});

/** Warnings are delivered on the next tick. */
const delivered = () => new Promise<void>((done) => setImmediate(done));

describe("withoutSqliteWarning", () => {
  it("drops Node's SQLite warning while loading, and keeps every other warning", async () => {
    process.on("warning", record);
    const emit = process.emitWarning;
    const loaded = withoutSqliteWarning(() => {
      process.emitWarning(
        "SQLite is an experimental feature and might change at any time",
        "ExperimentalWarning",
      );
      process.emitWarning("Something else", "DeprecationWarning");
      return "the module";
    });
    await delivered();
    expect(loaded).toBe("the module");
    expect(seen).toEqual(["DeprecationWarning: Something else"]);
    expect(process.emitWarning).toBe(emit);
  });

  it("puts process.emitWarning back when loading throws", () => {
    const emit = process.emitWarning;
    expect(() =>
      withoutSqliteWarning(() => {
        throw new Error("no sqlite");
      }),
    ).toThrow("no sqlite");
    expect(process.emitWarning).toBe(emit);
  });
});
