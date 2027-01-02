/**
 * Registry browse surface (describeItem / listItems) + the vocabulary drift
 * guard. @usegraft/mcp/registry's authoring enums (ITEM_TYPES / FILE_ROLES) must stay
 * identical to @usegraft/core/contracts' introspection enums, so the descriptor is the
 * single source of truth without contracts depending on registry.
 */
import {
  RegistryFileRole,
  RegistryItemDescriptor,
  RegistryItemType,
} from "@usegraft/core/contracts";
import { describe, expect, it } from "vitest";
import { FILE_ROLES, ITEM_TYPES } from "./manifest";
import { describeItem, findItem, listItems, loadItem } from "./registry";

describe("registry browse", () => {
  it("lists every bundled item as a valid descriptor, sorted by name", () => {
    const items = listItems();
    const names = items.map((item) => item.name);
    expect(names).toEqual([...names].sort());
    expect(names).toContain("comments");
    expect(names).toContain("scoped-access");
    for (const item of items) {
      expect(() => RegistryItemDescriptor.parse(item)).not.toThrow();
    }
  });

  it("describes one item without leaking the absolute dir", () => {
    const descriptor = describeItem(loadItem("comments"));
    expect(descriptor).toEqual({
      name: "comments",
      type: "bundle",
      description: expect.stringContaining("Moderated comments"),
      graftVersion: "*",
      dependencies: {},
      registryDependencies: ["scoped-access"],
      files: [
        { target: "graft/comments.collections.ts", role: "module" },
        { target: "graft/comments.ts", role: "module" },
      ],
      llms: true,
    });
    expect(descriptor).not.toHaveProperty("dir");
  });

  it("carries npm dependencies through", () => {
    const item = { ...loadItem("scoped-access"), dependencies: { "date-fns": "^4.1.0" } };
    const descriptor = describeItem(item);
    expect(descriptor.type).toBe("access");
    expect(descriptor.dependencies).toEqual({ "date-fns": "^4.1.0" });
    expect(descriptor.registryDependencies).toEqual([]);
  });
});

describe("vocabulary stays in lockstep with @usegraft/core/contracts", () => {
  it("ITEM_TYPES matches RegistryItemType", () => {
    expect([...ITEM_TYPES].sort()).toEqual([...RegistryItemType.options].sort());
  });

  it("FILE_ROLES matches RegistryFileRole", () => {
    expect([...FILE_ROLES].sort()).toEqual([...RegistryFileRole.options].sort());
  });
});

describe("findItem", () => {
  it("answers like loadItem from a catalogue read ahead of time", () => {
    const items = listItems();
    expect(findItem("comments", items)).toEqual(describeItem(loadItem("comments")));
    expect(() => findItem("nope", items)).toThrow(
      expect.objectContaining({ code: "REGISTRY_ITEM_NOT_FOUND" }),
    );
    expect(() => findItem("../comments", items)).toThrow(
      expect.objectContaining({ code: "REGISTRY_ITEM_INVALID" }),
    );
  });
});
