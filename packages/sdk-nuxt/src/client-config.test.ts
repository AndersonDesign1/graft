import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GraftError } from "@usegraft/contracts";
import { aliasClientCollections, clientConfigGuard } from "./client-config";

function project(withCollections: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "graft-nuxt-client-"));
  const configPath = join(dir, "graft.config.ts");
  writeFileSync(configPath, "export const collections = {};");
  const collectionsPath = join(dir, "graft.collections.ts");
  if (withCollections) writeFileSync(collectionsPath, "export const collections = {};");
  return { configPath, collectionsPath };
}

describe("the client alias for #graft/config", () => {
  it("points at graft.collections.ts, not graft.config.ts", () => {
    const { configPath, collectionsPath } = project(true);
    const config = {
      resolve: { alias: { "#graft/config": configPath, "~": "/app" } },
    };
    aliasClientCollections(config, configPath);
    expect(config.resolve.alias).toEqual({
      "#graft/config": collectionsPath,
      "~": "/app",
    });
  });

  it("replaces the entry when the alias is a list", () => {
    const { configPath, collectionsPath } = project(true);
    const config = {
      resolve: {
        alias: [{ find: "#graft/config", replacement: configPath }] as const,
      },
    };
    aliasClientCollections(config, configPath);
    expect(config.resolve.alias).toEqual([{ find: "#graft/config", replacement: collectionsPath }]);
  });

  it("never leads to graft.config.ts when graft.collections.ts is missing", async () => {
    const { configPath } = project(false);
    const config = { resolve: { alias: Object.fromEntries([["~", "/app"]]) } };
    aliasClientCollections(config, configPath);
    const target = config.resolve.alias["#graft/config"] ?? "";
    expect(target).not.toBe(configPath);
    const plugin = clientConfigGuard(configPath);
    expect(() => plugin.load(target)).toThrow(GraftError);
    expect(() => plugin.load(target)).toThrow(/graft\.collections\.ts/);
  });
});

describe("the client build guard", () => {
  const { configPath } = project(true);
  const plugin = clientConfigGuard(configPath);
  const resolvesTo = (id: string) => ({
    resolve: async () => ({ id }),
  });

  it("fails a client import that resolves to graft.config.ts, with a fix", async () => {
    const error = await plugin.resolveId
      .call(resolvesTo(configPath), "../graft.config", "/app/pages/index.vue", {
        ssr: false,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GraftError);
    expect(error).toMatchObject({ fix: expect.stringContaining("graft.collections.ts") });
  });

  it("leaves the server build alone", async () => {
    const result = await plugin.resolveId.call(
      resolvesTo(configPath),
      "../graft.config",
      "/server/x.ts",
      { ssr: true },
    );
    expect(result).toBeUndefined();
  });

  it("allows other files named like the config", async () => {
    const result = await plugin.resolveId.call(
      resolvesTo("/elsewhere/graft.config.ts"),
      "./graft.config",
      "/app/x.ts",
      { ssr: false },
    );
    expect(result).toBeUndefined();
  });
});
