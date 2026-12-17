import { mergePrimitives } from "@usegraft/core";
import * as primitives from "./graft";
import { siteCollections } from "./graft.collections";

export const index = "static";

export const { collections, functions } = mergePrimitives([
  { collections: siteCollections },
  primitives,
]);

// A side effect no bundler drops, so this text is in every build that
// includes graft.config.ts. The smoke checks the server build has it and the
// browser build does not.
Reflect.set(globalThis, "graftSmokeServerOnly", "graft-server-only-marker");
