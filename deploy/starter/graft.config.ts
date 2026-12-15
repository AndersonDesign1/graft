/**
 * The starter the one-click deploys serve (see deploy/README.md): two
 * collections whose content lives in the database, edited in Studio. Edit it
 * to add a field or a collection; Studio follows.
 */
import { defineCollection, field, mergePrimitives } from "@usegraft/core";
import * as primitives from "./graft";

// The content index lives in Postgres, at DATABASE_URL.
export const index = "postgres";

// Content is edited online, in Studio, and kept in the database: publishing
// puts a change live straight away. `graft pull` writes it to files when you
// want them.
export const content = { source: "database" };

export const pages = defineCollection({
  name: "pages",
  description: "Standalone pages: the home page, about, contact.",
  fields: {
    title: field.string({ description: "The page's headline and browser title." }),
    tagline: field.string({ optional: true, description: "A short line under the headline." }),
  },
});

export const posts = defineCollection({
  name: "posts",
  description: "Blog posts, newest first.",
  fields: {
    title: field.string({ description: "The post's headline." }),
    summary: field.text({ description: "One or two sentences for lists and previews." }),
    date: field.datetime({ description: "When it was published." }),
    author: field.string({ optional: true, description: "Who wrote it." }),
  },
});

export const { collections, functions } = mergePrimitives([
  { collections: { posts, pages } },
  primitives,
]);
