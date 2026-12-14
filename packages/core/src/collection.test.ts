import { CollectionDescriptor, GraftError } from "@usegraft/contracts";
import { describe, expect, expectTypeOf, it } from "vitest";
import { MAX_AGENT_INSTRUCTIONS_LENGTH, defineCollection, type DocumentData } from "./collection";
import { field, type JsonValue } from "./field";

const page = defineCollection({
  name: "page",
  description: "A marketing page.",
  fields: {
    title: field.string(),
    description: field.string({ optional: true }),
    order: field.number({ optional: true }),
    published: field.boolean(),
    meta: field.json({ optional: true }),
  },
});

describe("defineCollection", () => {
  it("defaults authority to file-authoritative", () => {
    expect(page.authority).toBe("file-authoritative");
  });

  it("validates documents via the generated Zod schema", () => {
    expect(page.schema.parse({ title: "Home", published: true })).toMatchObject({
      title: "Home",
    });
    expect(() => page.schema.parse({ published: true })).toThrow(); // title is required
  });

  it("produces a descriptor that satisfies the @usegraft/contracts contract", () => {
    const desc = page.describe();
    expect(() => CollectionDescriptor.parse(desc)).not.toThrow();
    expect(desc.fields.find((f) => f.name === "description")?.optional).toBe(true);
    expect(desc.fields.find((f) => f.name === "title")?.optional).toBe(false);
  });

  it("carries agentInstructions on the collection and its descriptor", () => {
    const posts = defineCollection({
      name: "posts",
      agentInstructions: "Second person. End with Next steps.",
      fields: { title: field.string() },
    });
    expect(posts.agentInstructions).toBe("Second person. End with Next steps.");
    const desc = posts.describe();
    expect(desc.agentInstructions).toBe("Second person. End with Next steps.");
    expect(CollectionDescriptor.parse(desc).agentInstructions).toBe(desc.agentInstructions);
  });

  it("leaves the descriptor unchanged when there are no agentInstructions", () => {
    expect("agentInstructions" in page.describe()).toBe(false);
  });

  it("accepts agentInstructions at the limit and rejects one character over", () => {
    const make = (length: number) =>
      defineCollection({
        name: "posts",
        agentInstructions: "x".repeat(length),
        fields: { title: field.string() },
      });
    expect(() => make(MAX_AGENT_INSTRUCTIONS_LENGTH)).not.toThrow();
    try {
      make(MAX_AGENT_INSTRUCTIONS_LENGTH + 1);
      expect.unreachable("defineCollection should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(GraftError);
      expect(error).toMatchObject({
        code: "CONFIG_INVALID",
        fix: expect.stringContaining("agentInstructions"),
      });
    }
  });

  it("infers the exact document type — the compile-time self-teaching contract", () => {
    type Page = DocumentData<typeof page>;
    expectTypeOf<Page>().toEqualTypeOf<{
      title: string;
      description?: string | undefined;
      order?: number | undefined;
      published: boolean;
      meta?: JsonValue | undefined;
    }>();

    // parse() returns the inferred type, not Record<string, unknown>.
    const doc = page.schema.parse({ title: "Home", published: true });
    expectTypeOf(doc.title).toEqualTypeOf<string>();
    expectTypeOf(doc.order).toEqualTypeOf<number | undefined>();
  });
});
