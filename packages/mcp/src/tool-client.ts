/**
 * What calling a tool looks like to code: the client's shape, and how a result
 * becomes an answer or the GraftError the tool threw. Apart from client.ts so
 * tools that run in this process (local.ts) need none of the MCP SDK.
 */
import { ErrorCodes, GraftError, type ErrorCode } from "@usegraft/core/contracts";

/** What a tool answers with: the JSON its result carries. */
export type ToolValue =
  | string
  | number
  | boolean
  | null
  | ToolValue[]
  | { [key: string]: ToolValue };

/** An object answer, which is what nearly every tool returns. */
export type ToolObject = { [key: string]: ToolValue };

export interface ToolInfo {
  name: string;
  title?: string;
  description?: string;
}

export interface ToolClient {
  /** Call a tool. Resolves to its answer; rejects with the GraftError it failed with. */
  call(name: string, input?: Record<string, unknown>): Promise<ToolValue>;
  /** Every tool the server offers. */
  tools(): Promise<ToolInfo[]>;
  close(): Promise<void>;
}

/** The fields of a tool's result that are read here, each checked before use. */
export interface CallResult {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export const isToolObject = (value: ToolValue | undefined): value is ToolObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function textOf(result: CallResult): string {
  return (result.content ?? [])
    .filter((part) => part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n");
}

function parseJson(text: string): ToolValue | undefined {
  try {
    // SAFETY: JSON.parse only ever produces JSON values.
    return JSON.parse(text) as ToolValue;
  } catch {
    return undefined;
  }
}

/**
 * The GraftError a failed tool call carries. `fail()` sends GraftErrorJSON;
 * anything else (the SDK's own input validation, a non-Graft error) becomes
 * INPUT_VALIDATION_FAILED with the text as its message.
 */
export function toolResultToGraftError(name: string, result: CallResult): GraftError {
  const text = textOf(result);
  const json = parseJson(text);
  if (
    isToolObject(json) &&
    typeof json.error === "string" &&
    Object.hasOwn(ErrorCodes, json.error)
  ) {
    // SAFETY: Object.hasOwn(ErrorCodes, …) just checked it is a known code.
    const code = json.error as ErrorCode;
    const options: ConstructorParameters<typeof GraftError>[0] = {
      code,
      message: typeof json.message === "string" ? json.message : `${name} failed.`,
    };
    if (typeof json.fix === "string") options.fix = json.fix;
    if (isToolObject(json.details)) options.details = json.details;
    return new GraftError(options);
  }
  return new GraftError({
    code: "INPUT_VALIDATION_FAILED",
    message: text || `${name} failed.`,
    fix: `Check the input against the tool's schema: graft mcp tools lists them, and describe_schema shows the content fields.`,
    details: { tool: name },
  });
}

/** The refusal for a tool this project's server does not have. */
export function unknownTool(name: string): GraftError {
  return new GraftError({
    code: "ROUTE_NOT_FOUND",
    message: `This project's MCP server has no ${name} tool.`,
    fix: "Run `graft mcp tools` to see the tools it offers. Some exist only for some projects: drafts, for example, only where content is kept in the database or saved to GitHub.",
    details: { tool: name },
  });
}

/** What a call's result answers, or throws: the same reading wherever the tool ran. */
export function toolAnswer(name: string, result: CallResult): ToolValue {
  if (result.isError) throw toolResultToGraftError(name, result);
  if (result.structuredContent) {
    // SAFETY: structuredContent is the JSON object the tool returned.
    return result.structuredContent as ToolObject;
  }
  const text = textOf(result);
  const parsed = parseJson(text);
  return parsed === undefined ? text : parsed;
}
