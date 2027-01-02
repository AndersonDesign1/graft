/**
 * Calling the project's tools from code, the way an agent calls them.
 *
 * The graft CLI's content commands are these tools run by name, so a command
 * and the tool an agent uses cannot drift apart: same validation, same scopes,
 * same answer. `openLocalTools` (local.ts) runs the tools in this process;
 * `connectInProcess` does it through a real server; `connectRemote` reaches a hosted deployment's /api/mcp with a bearer token;
 * `connectClient` takes any other transport.
 *
 * A failed call comes back as the GraftError the tool threw (code, message,
 * fix, details), rebuilt from the JSON `fail()` sends.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { GraftError } from "@usegraft/core/contracts";
import {
  toolAnswer,
  unknownTool,
  type CallResult,
  type ToolClient,
  type ToolInfo,
  type ToolValue,
} from "./tool-client";
import { VERSION } from "./version";

export {
  isToolObject,
  toolResultToGraftError,
  type ToolClient,
  type ToolInfo,
  type ToolObject,
  type ToolValue,
} from "./tool-client";

/** A client on any transport. The caller owns the transport's other end. */
export async function connectClient(
  transport: Transport,
  onClose: () => Promise<void> = async () => {},
): Promise<ToolClient> {
  const client = new Client({ name: "graft-cli", version: VERSION });
  await client.connect(transport);
  let listed: ToolInfo[] | undefined;

  const tools = async (): Promise<ToolInfo[]> => {
    if (!listed) {
      const { tools: all } = await client.listTools();
      listed = all.map((tool) => {
        const info: ToolInfo = { name: tool.name };
        if (tool.title) info.title = tool.title;
        if (tool.description) info.description = tool.description;
        return info;
      });
    }
    return listed;
  };

  const call = async (name: string, input: Record<string, unknown> = {}): Promise<ToolValue> => {
    if (!(await tools()).some((tool) => tool.name === name)) {
      throw unknownTool(name);
    }
    // SAFETY: callTool's result is the protocol's CallToolResult; CallResult
    // names the three fields toolAnswer reads, each checked before use.
    return toolAnswer(name, (await client.callTool({ name, arguments: input })) as CallResult);
  };

  return {
    call,
    tools,
    async close() {
      await client.close();
      await onClose();
    },
  };
}

/** A client for a server running in this process. */
export async function connectInProcess(server: McpServer): Promise<ToolClient> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  return connectClient(clientSide, () => server.close());
}

export interface RemoteOptions {
  /** The site's origin, such as https://cms.example.com. */
  origin: string;
  /** A bearer token the site accepts, such as one made in Studio under Developer, Agents. */
  token: string;
}

/**
 * What a failed HTTP exchange means for the person at the terminal: a token
 * the site refused (TOKEN_INVALID), or a site that could not be reached or is
 * not Graft (REMOTE_UNREACHABLE). A GraftError from a tool passes through.
 */
export function remoteError(error: unknown, origin: string): GraftError {
  if (error instanceof GraftError) return error;
  const status = error instanceof StreamableHTTPError ? error.code : undefined;
  const message = error instanceof Error ? error.message : String(error);
  if (status === 401 || status === 403) {
    return new GraftError({
      code: "TOKEN_INVALID",
      message: `${origin} refused the token (HTTP ${status}).`,
      fix: `Run \`graft login ${origin}\` with a token made in Studio under Developer, Agents, or set GRAFT_TOKEN. A revoked token stops working at once.`,
      details: { origin, status },
    });
  }
  return new GraftError({
    code: "REMOTE_UNREACHABLE",
    message: `Could not use the MCP endpoint at ${origin}/api/mcp: ${message}`,
    fix: "Check the address with `graft auth status`, and that the site runs graft serve. Log in again with `graft login <url>` if it moved.",
    details: status === undefined ? { origin } : { origin, status },
  });
}

/**
 * A client for a hosted deployment's /api/mcp. Redirects are not followed, so
 * the token is only ever sent to the origin it was given for.
 */
export async function connectRemote(options: RemoteOptions): Promise<ToolClient> {
  const transport = new StreamableHTTPClientTransport(new URL("/api/mcp", options.origin), {
    requestInit: {
      headers: { authorization: `Bearer ${options.token}` },
      redirect: "manual",
    },
  });
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw remoteError(error, options.origin);
    }
  };
  const client = await guard(() => connectClient(transport));
  return {
    call: (name, input) => guard(() => client.call(name, input)),
    tools: () => guard(() => client.tools()),
    close: () => client.close(),
  };
}
