/**
 * comments — the collection (owned code; edit freely).
 *
 * Kept apart from the functions in graft/comments.ts so the browser can import
 * it: this file holds no functions and no server-only imports. Keep it that way.
 */
import { defineCollection, field } from "@usegraft/core";

export const comments = defineCollection({
  name: "comments",
  authority: "db-authoritative",
  description: "Visitor comments, held for moderation until approved.",
  fields: {
    pageSlug: field.string({
      maxLength: 200,
      description: "Slug of the page the comment belongs to.",
    }),
    author: field.string({ maxLength: 80, description: "Commenter's display name." }),
    body: field.text({ maxLength: 4000, description: "The comment text." }),
    approved: field.boolean({ description: "Only approved comments list publicly." }),
  },
});

export const collections = { comments };
