/**
 * Introspection — what this project contains and how to call it.
 *
 * Everything an agent needs to teach itself the schema before touching it.
 */
import { GraftError, type SchemaDescription } from "@usegraft/core/contracts";
import { z } from "zod";
import { teachFieldFormats } from "../tool-helpers";
import { guarded } from "../tool-result";
import { READS } from "./annotations";
import {
  describeFunctionOutput,
  describeSchemaOutput,
  listCollectionsOutput,
  listFunctionsOutput,
} from "./outputs";
import type { RegisterTools } from "./deps";

/**
 * What kinds of content exist. Safe to publish: a collection name and a field
 * count describe the documents, not the project's API.
 */
export const registerCollectionIntrospection: RegisterTools = (server, deps) => {
  const { branchId, collections } = deps;

  server.registerTool(
    "list_collections",
    {
      title: "List collections",
      outputSchema: listCollectionsOutput,
      annotations: READS,
      description:
        "List every registered content collection (name, description, agentInstructions when set, authority, field count). Start here to learn what kinds of content this project has.",
      inputSchema: {},
    },
    () =>
      guarded(() => ({
        branch: branchId,
        collections: Object.values(collections).map((collection) => {
          const descriptor = collection.describe();
          return {
            name: descriptor.name,
            description: descriptor.description,
            ...(descriptor.agentInstructions
              ? { agentInstructions: descriptor.agentInstructions }
              : {}),
            authority: descriptor.authority,
            fields: descriptor.fields.length,
          };
        }),
      })),
  );
};

/**
 * The function surface, and the schema view that carries it.
 *
 * `describe_schema` has included `functions` since P6.2, which makes it the
 * project's API rather than its content shape — so it belongs here, with the
 * function tools, and not on a mount open to the internet.
 */
export const registerFunctionIntrospection: RegisterTools = (server, deps) => {
  const { branchId, collections, functions, functionsByName } = deps;

  server.registerTool(
    "describe_schema",
    {
      title: "Describe the content schema",
      outputSchema: describeSchemaOutput,
      annotations: READS,
      description:
        "Full schema introspection: every collection with its typed fields (name, type, optional, description) and its agentInstructions (how to write there) when set, plus every registered function (kind, args, public/destructive). Documents also accept an optional kebab-case `slug` (defaults to the filename). Prefer list_functions / describe_function when you only need the function surface.",
      inputSchema: {},
    },
    () =>
      guarded((): SchemaDescription => {
        return {
          collections: Object.values(collections).map((collection) => {
            const descriptor = collection.describe();
            return { ...descriptor, fields: descriptor.fields.map(teachFieldFormats) };
          }),
          functions: [...functionsByName.values()].map((fn) => fn.describe()),
        };
      }),
  );

  server.registerTool(
    "list_functions",
    {
      title: "List functions",
      outputSchema: listFunctionsOutput,
      annotations: READS,
      description:
        "List every registered typed function (name, kind, public, destructive, short description). Use describe_function for the full input schema, then run_function to invoke. Mutations reject anonymous callers unless public: true; destructive functions always require human approval (graft approve).",
      inputSchema: {},
    },
    () =>
      guarded(() => ({
        branch: branchId,
        functions: [...functionsByName.values()].map((fn) => {
          const d = fn.describe();
          return {
            name: d.name,
            kind: d.kind,
            description: d.description,
            public: d.public,
            destructive: d.destructive,
            args: d.args.length,
          };
        }),
      })),
  );

  server.registerTool(
    "describe_function",
    {
      title: "Describe one function",
      outputSchema: describeFunctionOutput,
      annotations: READS,
      description:
        "Full introspection for one function: kind, args (name/type/optional/description), returns, public, destructive. Use this before run_function so the input object matches the schema.",
      inputSchema: {
        name: z.string().describe("Function name as returned by list_functions"),
      },
    },
    ({ name }) =>
      guarded(() => {
        const fn = functionsByName.get(name);
        if (!fn) {
          throw new GraftError({
            code: "FUNCTION_NOT_FOUND",
            message: `No function named "${name}" is registered.`,
            fix: `Call list_functions and use one of: ${[...functionsByName.keys()].join(", ") || "(none registered)"}.`,
            details: { requested: name, available: [...functionsByName.keys()] },
          });
        }
        return fn.describe();
      }),
  );
};
