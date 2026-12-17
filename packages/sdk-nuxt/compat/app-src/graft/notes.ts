import { defineFunction } from "@usegraft/core";

// A side effect no bundler drops: the smoke checks the server build has this
// text and the browser build does not, as it does for graft.config.ts.
Reflect.set(globalThis, "graftSmokePrimitiveServerOnly", "graft-primitive-server-only-marker");

export const functions: Record<string, ReturnType<typeof defineFunction>> = {};
