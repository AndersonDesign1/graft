import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GraftError } from "@usegraft/core/contracts";
import { clientConfigGuard } from "./client-config";

function project(withCollections: boolean, configName = "graft.config.ts") {
  const dir = mkdtempSync(join(tmpdir(), "graft-nuxt-client-"));
  const configPath = join(dir, configName);
  writeFileSync(configPath, "export const collections = {};");
  const collectionsPath = join(dir, "graft.collections.ts");
  if (withCollections) writeFileSync(collectionsPath, "export const collections = {};");
  return { configPath, collectionsPath };
}

/** The part of a Vite plugin context the guard reads. */
interface PluginContext {
  resolve: () => Promise<{ id: string }>;
  environment?: { config: { consumer: string } };
}

describe("the browser build's collections", () => {
  const resolvesTo = (id: string, consumer?: string) => {
    const context: PluginContext = { resolve: async () => ({ id }) };
    if (consumer) context.environment = { config: { consumer } };
    return context;
  };
  const runtime = "/app/node_modules/@usegraft/sdk-nuxt/dist/runtime/app/composables.js";

  it("sends Graft's runtime to graft.collections.ts once the alias names graft.config.ts", async () => {
    const { configPath, collectionsPath } = project(true);
    const plugin = clientConfigGuard(configPath);
    // Vite's alias has already turned #graft/config into the config's path.
    expect(
      await plugin.resolveId.call(resolvesTo(configPath), configPath, runtime, { ssr: false }),
    ).toBe(collectionsPath);
    expect(await plugin.resolveId.call(resolvesTo(configPath), "#graft/config", runtime)).toBe(
      collectionsPath,
    );
  });

  it("reads the build from Vite's environment when there is one", async () => {
    const { configPath, collectionsPath } = project(true);
    const plugin = clientConfigGuard(configPath);
    expect(await plugin.resolveId.call(resolvesTo(configPath, "client"), configPath, runtime)).toBe(
      collectionsPath,
    );
    expect(
      await plugin.resolveId.call(resolvesTo(configPath, "server"), configPath, runtime),
    ).toBeUndefined();
  });

  it("sends Graft's runtime to graft.collections.ts for a config with another name", async () => {
    const { configPath, collectionsPath } = project(true, "content.ts");
    const plugin = clientConfigGuard(configPath);
    expect(
      await plugin.resolveId.call(resolvesTo(configPath), configPath, runtime, { ssr: false }),
    ).toBe(collectionsPath);
    const error = await plugin.resolveId
      .call(resolvesTo(configPath), "../content", "/app/pages/index.vue", { ssr: false })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GraftError);
  });

  it("never leads to graft.config.ts when graft.collections.ts is missing", async () => {
    const { configPath } = project(false);
    const plugin = clientConfigGuard(configPath);
    const target = await plugin.resolveId.call(resolvesTo(configPath), configPath, runtime, {
      ssr: false,
    });
    expect(target).not.toBe(configPath);
    expect(() => plugin.load(String(target))).toThrow(/graft\.collections\.ts/);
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
