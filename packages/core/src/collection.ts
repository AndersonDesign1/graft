/**
 * defineCollection — the core "everything is code" primitive.
 *
 * A collection is a content type defined entirely in code: its fields (Zod), its
 * content-authority mode, and a describe() that yields a @usegraft/contracts
 * CollectionDescriptor so MCP `describe_schema` and the CLI all agree on shape.
 *
 * The collection is generic over its fields, so the document type is inferred —
 * `DocumentData<typeof posts>` is the exact frontmatter shape, no codegen needed.
 */
import { GraftError, type CollectionDescriptor, type ContentAuthority } from "@usegraft/contracts";
import { z } from "zod";
import { toFieldDescriptor, type FieldDefinition } from "./field";

/** The Zod object shape derived from a fields record. */
export type FieldsShape<TFields extends Record<string, FieldDefinition>> = {
  [K in keyof TFields]: TFields[K]["zod"];
};

/**
 * Plain data inferred field-by-field (same result as z.infer of the collection
 * schema when field.object/array keep their generics — see field.ts).
 */
export type InferFieldsData<TFields extends Record<string, FieldDefinition>> = {
  [K in keyof TFields]: z.infer<TFields[K]["zod"]>;
};

export interface CollectionConfig<
  TFields extends Record<string, FieldDefinition> = Record<string, FieldDefinition>,
> {
  name: string;
  /** Defaults to "file-authoritative" (authored content lives in git). */
  authority?: ContentAuthority;
  description?: string;
  fields: TFields;
  /**
   * Reading order for this collection's `section` values, when it groups.
   * Declared here so the site nav and every tool that lists content sort the
   * same way; unlisted sections sort last. See CollectionDescriptor.sections.
   */
  sections?: readonly string[];
  /**
   * How an agent should write documents in this collection: tone, required
   * sections, what never to do. MCP hands it to the agent in `describe_schema`,
   * `list_collections`, the schema resource and the author and revise prompts.
   * Up to `MAX_AGENT_INSTRUCTIONS_LENGTH` characters.
   */
  agentInstructions?: string;
}

export interface Collection<
  TFields extends Record<string, FieldDefinition> = Record<string, FieldDefinition>,
> {
  name: string;
  authority: ContentAuthority;
  description?: string;
  fields: TFields;
  /** Declared reading order for `section` values; unlisted sections sort last. */
  sections?: readonly string[];
  /** Writing instructions for agents authoring in this collection. */
  agentInstructions?: string;
  /** Zod schema validating a full document's data for this collection. */
  schema: z.ZodObject<FieldsShape<TFields>>;
  /** Introspection descriptor — the single source of truth for describe_schema. */
  describe(): CollectionDescriptor;
}

/**
 * A collection with any field shape — use this (not `Collection`) when accepting
 * heterogeneous collections, e.g. `Record<string, AnyCollection>` in the compiler.
 * Concrete `Collection<…>` instances are not assignable to the bare default
 * (`ZodObject` is invariant enough to reject it), but they all satisfy `any`.
 */
// oxlint-disable-next-line no-explicit-any -- concrete collections satisfy only `any`, as the comment above says
export type AnyCollection = Collection<any>;

/** The inferred document data type for a collection: `DocumentData<typeof posts>`. */
export type DocumentData<TCollection extends AnyCollection> = z.infer<TCollection["schema"]>;

/** Longest `agentInstructions` accepted, in characters. */
export const MAX_AGENT_INSTRUCTIONS_LENGTH = 4000;

export function defineCollection<TFields extends Record<string, FieldDefinition>>(
  config: CollectionConfig<TFields>,
): Collection<TFields> {
  const authority: ContentAuthority = config.authority ?? "file-authoritative";

  const instructionsLength = config.agentInstructions?.length ?? 0;
  if (instructionsLength > MAX_AGENT_INSTRUCTIONS_LENGTH) {
    throw new GraftError({
      code: "CONFIG_INVALID",
      message: `Collection "${config.name}" has agentInstructions of ${instructionsLength} characters; the limit is ${MAX_AGENT_INSTRUCTIONS_LENGTH}.`,
      fix: `Shorten \`agentInstructions\` on the "${config.name}" collection to ${MAX_AGENT_INSTRUCTIONS_LENGTH} characters or fewer. Keep tone, required sections and hard rules, and move anything longer into a docs page the agent can read.`,
      details: {
        collection: config.name,
        length: instructionsLength,
        max: MAX_AGENT_INSTRUCTIONS_LENGTH,
      },
    });
  }

  const shape = Object.fromEntries(
    Object.entries(config.fields).map(([key, def]) => [key, def.zod]),
  ) as FieldsShape<TFields>;
  const schema = z.object(shape);

  return {
    name: config.name,
    authority,
    description: config.description,
    fields: config.fields,
    sections: config.sections,
    agentInstructions: config.agentInstructions,
    schema,
    describe(): CollectionDescriptor {
      const fields = Object.entries(config.fields).map(([name, def]) =>
        toFieldDescriptor(name, def),
      );
      return {
        name: config.name,
        authority,
        fields,
        description: config.description,
        ...(config.sections ? { sections: [...config.sections] } : {}),
        ...(config.agentInstructions ? { agentInstructions: config.agentInstructions } : {}),
      };
    },
  };
}
