import { defineCollection, field } from "@usegraft/core";

/** A collection a primitive owns: it must reach the browser with no function code. */
export const notes = defineCollection({
  name: "notes",
  fields: { title: field.string(), summary: field.string() },
});

export const collections = { notes };
