/**
 * `@usegraft/mcp/local`: a project's tools, called in this process.
 *
 * `graft content get` is one tool call. Making it through an MCP client and
 * server loaded the protocol's SDK, two schema validators and a schema
 * converter to reach a function in the same process, which took longer than
 * the call. So this registers the same tools with something that only
 * remembers them, and calls the one that was asked for.
 *
 * What a call does is what the server does with one: the input is checked
 * against the tool's own schema and refused in the same words, and the result
 * is read the same way. `local.test.ts` holds the two equal.
 */
import type { MdxScanCache } from "@usegraft/mdx-safety";
import { z } from "zod";
import type { GraftMcpOptions } from "./options";
import {
  toolAnswer,
  toolResultToGraftError,
  unknownTool,
  type CallResult,
  type ToolClient,
  type ToolInfo,
} from "./tool-client";
import { openToolDeps } from "./tool-deps";
import { registerTools } from "./tools/all";
import type { ToolDeps, ToolTarget } from "./tools/deps";

export type { ToolClient, ToolInfo, ToolObject, ToolValue } from "./tool-client";

/** A tool as its group registered it. */
interface LocalTool {
  info: ToolInfo;
  input: z.ZodType | undefined;
  run: (...args: unknown[]) => Promise<CallResult> | CallResult;
}

interface ToolConfig {
  title?: string;
  description?: string;
  inputSchema?: z.ZodRawShape | z.ZodType;
}

/** Every tool the groups register, by name, in the order they do. */
function collectTools(deps: ToolDeps): Map<string, LocalTool> {
  const tools = new Map<string, LocalTool>();
  const keep = (name: string, config: ToolConfig, run: LocalTool["run"]): void => {
    const info: ToolInfo = { name };
    if (config.title) info.title = config.title;
    if (config.description) info.description = config.description;
    const schema = config.inputSchema;
    const input = schema === undefined || schema instanceof z.ZodType ? schema : z.object(schema);
    tools.set(name, { info, input, run });
  };
  // SAFETY: a tool group passes registerTool a name, a config and a handler,
  // which `keep` takes, and never reads what it returns.
  registerTools({ registerTool: keep as ToolTarget["registerTool"] }, deps);
  return tools;
}

/** One line for each thing wrong with an input, as the SDK writes them. */
function inputProblems(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.path.length === 0
        ? issue.message
        : `${issue.message} at ${z.core.toDotPath(issue.path)}`,
    )
    .join("\n");
}

/** A call refused before the tool ran, or a tool that failed with no GraftError of its own. */
const failed = (text: string): CallResult => ({ isError: true, content: [{ type: "text", text }] });

async function callTool(
  name: string,
  tool: LocalTool,
  input: Record<string, unknown>,
): Promise<CallResult> {
  if (!tool.input) return tool.run();
  const parsed = await tool.input.safeParseAsync(input);
  if (!parsed.success) {
    return failed(
      `MCP error -32602: Input validation error: Invalid arguments for tool ${name}: ${inputProblems(parsed.error)}`,
    );
  }
  return tool.run(parsed.data);
}

export interface LocalToolOptions extends GraftMcpOptions {
  /**
   * Past safety scans, so a write does not parse every other document in the
   * project again. What a write sends is always scanned. Only for a person's
   * own commands: a server for anyone else scans everything every time.
   */
  mdxScanCache?: MdxScanCache;
}

/** The tools `createGraftMcp` would serve for these options, called directly. */
export function openLocalTools(options: LocalToolOptions): ToolClient {
  const list = collectTools(openToolDeps(options, { mdxScanCache: options.mdxScanCache }));
  return {
    async call(name, input = {}) {
      const tool = list.get(name);
      if (!tool) throw unknownTool(name);
      let result: CallResult;
      try {
        result = await callTool(name, tool, input);
      } catch (error) {
        throw toolResultToGraftError(
          name,
          failed(error instanceof Error ? error.message : String(error)),
        );
      }
      return toolAnswer(name, result);
    },
    tools: async () => [...list.values()].map((tool) => tool.info),
    close: async () => {},
  };
}
