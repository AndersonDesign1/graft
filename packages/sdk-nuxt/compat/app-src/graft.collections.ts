import { defineCollection, field, mergePrimitives } from "@usegraft/core";
import * as primitives from "./graft/index.collections";

export const pages = defineCollection({
  name: "pages",
  fields: { title: field.string(), summary: field.string() },
});

export const siteCollections = { pages };

export const { collections } = mergePrimitives([{ collections: siteCollections }, primitives]);
