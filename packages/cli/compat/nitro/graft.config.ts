/** What the smoke serves on every host: a collection in the database, and a function. */
import { defineCollection, defineFunction, field } from "@usegraft/core";

export const index = "postgres";
export const content = { source: "database" };

const posts = defineCollection({
  name: "posts",
  description: "Posts.",
  fields: { title: field.string({ description: "The post's headline." }) },
});

const echo = defineFunction({
  name: "echo",
  kind: "query",
  public: true,
  input: { message: field.string() },
  handler: ({ input }) => ({ echoed: input.message }),
});

export const collections = { posts };
export const functions = { echo };
