import { describe, expect, it } from "vitest";
import { inTurn, writingContent } from "./in-turn";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("inTurn", () => {
  it("runs work under one key one at a time, in the order it was asked for", async () => {
    const gate = deferred();
    const log: string[] = [];
    const first = inTurn("a", async () => {
      log.push("first starts");
      await gate.promise;
      log.push("first ends");
    });
    const second = inTurn("a", async () => log.push("second"));
    // Another key isn't held up.
    await inTurn("b", async () => log.push("other key"));
    gate.resolve();
    await Promise.all([first, second]);
    expect(log).toEqual(["first starts", "other key", "first ends", "second"]);
  });

  it("gives a failure to its own caller, and goes on with the next", async () => {
    const failing = inTurn("a", async () => {
      throw new Error("disk full");
    });
    const next = inTurn("a", async () => "saved");
    await expect(failing).rejects.toThrow("disk full");
    expect(await next).toBe("saved");
  });

  it("knows one content folder by any path to it", async () => {
    const gate = deferred();
    const log: string[] = [];
    const first = writingContent("/site/content", async () => {
      await gate.promise;
      log.push("first");
    });
    const second = writingContent("/site/pages/../content/", async () => log.push("second"));
    await writingContent("/other", async () => undefined);
    gate.resolve();
    await Promise.all([first, second]);
    expect(log).toEqual(["first", "second"]);
  });
});
