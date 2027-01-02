/**
 * Shared internals the tool groups lean on.
 *
 * These were module-level in server.ts, reachable by every tool because they
 * lived in the same file. Splitting the tools out made that dependency explicit
 * rather than ambient — which is the point of the split.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "@usegraft/core/compiler/static";
import {
  GraftError,
  type ErrorCode,
  type FieldDescriptor,
  type GraftErrorJSON,
} from "@usegraft/core/contracts";
import { APPROVAL_HEADER, type AnyCollection, type GraftFunctionsHandler } from "@usegraft/core";
import type { ApprovalElicitor } from "./approval-elicitation";

/**
 * Invoke a function through a createFunctionsHandler instance via a synthetic
 * Request — the shared bridge behind run_function and delete_content, so MCP
 * calls take the exact pipeline `POST /api/fn/<name>` takes (validation,
 * access, rate limits, audit, human gate). Failures become GraftErrors.
 */
export async function invokeFunction(
  handler: GraftFunctionsHandler,
  name: string,
  input: Record<string, unknown>,
  identity: { credential?: string; approval?: string },
): Promise<{ data: unknown; correlationId?: string; status: number }> {
  const headers = new Headers({ "content-type": "application/json" });
  if (identity.credential) {
    const token = identity.credential.trim();
    headers.set(
      "authorization",
      token.toLowerCase().startsWith("bearer ") ? token : `Bearer ${token}`,
    );
  }
  if (identity.approval) headers.set(APPROVAL_HEADER, identity.approval);

  const response = await handler(
    new Request(`http://graft.local/fn/${encodeURIComponent(name)}`, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    }),
  );
  const body: unknown = await response.json();
  const correlationId = response.headers.get("x-graft-correlation-id") ?? undefined;

  if (!response.ok) {
    throw graftErrorFromBody(body, correlationId);
  }
  const data =
    body !== null && typeof body === "object" && "data" in body
      ? (body as { data: unknown }).data
      : body;
  return { data, correlationId, status: response.status };
}

/** The approval id a DESTRUCTIVE_OP_REQUIRES_APPROVAL refusal was filed under. */
function filedApprovalId(error: unknown): string | undefined {
  if (!(error instanceof GraftError) || error.code !== "DESTRUCTIVE_OP_REQUIRES_APPROVAL") {
    return undefined;
  }
  const id = error.details?.approvalId;
  return typeof id === "string" ? id : undefined;
}

/**
 * Invoke a function, and if it files an approval, offer the human the chance to
 * decide it now rather than in another terminal.
 *
 * The retry passes the approval id back through the ordinary path, so the
 * one-shot consume, the input binding and the audit row are the same ones the
 * out-of-band flow produces. Nothing here decides anything: `elicit` either
 * comes back with a decided approval or it does not, and without an elicitor
 * this is `invokeFunction` unchanged.
 */
export async function invokeFunctionWithApproval(
  handler: GraftFunctionsHandler,
  name: string,
  input: Record<string, unknown>,
  identity: { credential?: string; approval?: string },
  elicit?: ApprovalElicitor,
): Promise<{ data: unknown; correlationId?: string; status: number }> {
  try {
    return await invokeFunction(handler, name, input, identity);
  } catch (error) {
    const approvalId = filedApprovalId(error);
    // Only a fresh refusal is worth asking about. A caller that already sent an
    // approval and still got refused has a different problem, and re-asking
    // would turn one human decision into a loop.
    if (approvalId === undefined || elicit === undefined || identity.approval !== undefined) {
      throw error;
    }

    const approved = await elicit({ approvalId, functionName: name, input });
    if (approved === undefined) throw error;

    return invokeFunction(handler, name, input, { ...identity, approval: approved });
  }
}

/**
 * What a value of each field type looks like, for the types whose name alone
 * does not say. Core's describe() is surface-neutral (a CLI user uploads with
 * `graft asset put`), so describe_schema appends these here: the P6.5 live
 * cold agent had to infer the asset shape from existing documents. Each hint
 * states exactly what the validator accepts, so an agent's first write passes.
 */
const FIELD_HINTS = new Map([
  [
    "asset",
    "Asset reference: the value is an object { key, alt? }. Upload the file with the put_asset tool first — its response includes the exact snippet to use here.",
  ],
  [
    "url",
    'A full http or https address, like "https://example.com". Relative paths and other schemes are refused.',
  ],
  ["email", 'One email address, like "ada@example.com".'],
  ["color", 'A hex color, "#rgb" or "#rrggbb", like "#3b82f6".'],
]);

/** Append each field's value hint to its description. Recursive: fields nest in objects and arrays. */
export function teachFieldFormats(fieldDescriptor: FieldDescriptor): FieldDescriptor {
  const hint = FIELD_HINTS.get(fieldDescriptor.type);
  const taught: FieldDescriptor = {
    ...fieldDescriptor,
    ...(hint !== undefined
      ? {
          description: fieldDescriptor.description
            ? `${fieldDescriptor.description} ${hint}`
            : hint,
        }
      : {}),
  };
  if (fieldDescriptor.fields) taught.fields = fieldDescriptor.fields.map(teachFieldFormats);
  if (fieldDescriptor.items) taught.items = teachFieldFormats(fieldDescriptor.items);
  return taught;
}

/**
 * The functions handler speaks HTTP — its approval fixes say "retry with the
 * header `x-graft-approval: <id>`". Over MCP there are no headers; the retry
 * carries the `approval` tool argument instead. Translate at the boundary so
 * the error self-teaches on the surface it is actually served on.
 */
export function toMcpFix(fix: string | undefined): string | undefined {
  if (!fix) return fix;
  return fix
    .replace(/the header `x-graft-approval: ([^`]+)`/g, 'the `approval` argument set to "$1"')
    .replace(/WITHOUT the x-graft-approval header/g, "WITHOUT the `approval` argument");
}

/** Rebuild a GraftError from a functions-handler / HTTP error body. */
export function graftErrorFromBody(body: unknown, correlationId?: string): GraftError {
  if (body !== null && typeof body === "object") {
    const json = body as GraftErrorJSON;
    if (typeof json.error === "string" && typeof json.message === "string") {
      return new GraftError({
        code: json.error as ErrorCode,
        message: json.message,
        fix: toMcpFix(json.fix),
        details: {
          ...json.details,
          ...(correlationId ? { correlationId } : {}),
        },
      });
    }
  }
  return new GraftError({
    code: "FUNCTION_EXECUTION_FAILED",
    message: "Function invocation failed with a non-GraftError response.",
    fix: "Inspect the server logs; retry with list_functions / describe_function to confirm the name and input shape.",
    details: { body, correlationId },
  });
}

/**
 * Reject a write whose slug is already claimed by a different file. Files that
 * currently fail to parse are skipped — they can't reliably claim a slug, and
 * compile() will surface them with their own fix.
 */
export function assertSlugFree(
  contentDir: string,
  collectionName: string,
  collection: AnyCollection,
  slug: string,
  targetSourcePath: string,
  /** The collection's files, when a store is the source and there is no checkout to read. */
  files?: ReadonlyArray<{ path: string; raw: string }>,
): void {
  if (files) {
    for (const file of files) {
      if (file.path === targetSourcePath || !/\.mdx?$/.test(file.path)) continue;
      let existingSlug: string;
      try {
        existingSlug = parseDocument(file.raw, collection, file.path).slug;
      } catch {
        continue;
      }
      if (existingSlug === slug) throw slugTaken(slug, collectionName, file.path, targetSourcePath);
    }
    return;
  }
  const dir = join(contentDir, collectionName);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return;

  for (const name of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const normalized = name.split("\\").join("/");
    const sourcePath = `${collectionName}/${normalized}`;
    const full = join(dir, name);
    if (sourcePath === targetSourcePath || !/\.mdx?$/.test(name) || statSync(full).isDirectory()) {
      continue;
    }
    let existingSlug: string;
    try {
      existingSlug = parseDocument(readFileSync(full, "utf8"), collection, sourcePath).slug;
    } catch {
      continue;
    }
    if (existingSlug === slug) throw slugTaken(slug, collectionName, sourcePath, targetSourcePath);
  }
}

function slugTaken(
  slug: string,
  collectionName: string,
  sourcePath: string,
  targetSourcePath: string,
): GraftError {
  return new GraftError({
    code: "SLUG_NOT_UNIQUE",
    message: `Slug "${slug}" in collection "${collectionName}" is already used by ${sourcePath}`,
    fix: `Update that document instead (write_content with slug "${slug}" targets ${targetSourcePath}, but ${sourcePath} owns the slug via frontmatter), or pick a different slug.`,
    details: { slug, collection: collectionName, existing: sourcePath },
  });
}
