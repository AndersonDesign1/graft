/**
 * Content tools — reading and authoring the MDX files git owns.
 *
 * Reads go to the files rather than the index, because git is authoritative and an agent must see the truth it can edit.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  composeDocument,
  parseDocument,
  readCollectionDocs,
  type ProjectedDoc,
  resolveContained,
  SLUG_RE,
  writingContent,
  FilesystemStore,
} from "@usegraft/core/compiler/static";
import { GraftError } from "@usegraft/core/contracts";
import type { AnyCollection } from "@usegraft/core";
import { assertSearchQuery, scopeChain } from "@usegraft/core/db/static";
import { z } from "zod";
import { documentInStore, documentNotFound, findDoc, requireCollection } from "../content-hints";
import { assertSlugFree, invokeFunctionWithApproval } from "../tool-helpers";
import { documentLink } from "./resource-uri";
import { guarded } from "../tool-result";
import { DESTROYS, READS, WRITES } from "./annotations";
import {
  getContentOutput,
  listContentOutput,
  searchContentOutput,
  writeContentOutput,
} from "./outputs";
import type { RegisterTools } from "./deps";

/**
 * Reading and searching documents. Split from the write half because the
 * public documentation server registers these and nothing else — a mount whose
 * whole purpose is public should not be one `if` away from `write_content`.
 */
/**
 * A slug names a file, so refuse anything that could name a *different* file.
 *
 * In the handler rather than the input schema on purpose: a zod `.regex()`
 * rejects before the tool body runs, and the SDK surfaces that as a bare
 * protocol error with no `fix` — which is exactly the self-teaching an agent
 * needs here, since the correct slug is one edit away. `resolveContained` is
 * still applied downstream as the backstop that does not depend on this.
 */
function assertSlugShape(slug: string, collection: string): void {
  if (SLUG_RE.test(slug)) return;
  throw new GraftError({
    code: "INVALID_SLUG",
    message: `Slug "${slug}" is not URL-safe.`,
    fix: 'Slugs must be kebab-case: lowercase letters, digits, and single hyphens (e.g. "getting-started"). A slug names a file inside the collection directory, so it cannot contain "/", ".." or a drive letter.',
    details: { slug, collection, pattern: SLUG_RE.source },
  });
}

export const registerContentReadTools: RegisterTools = (server, deps) => {
  const { branchId, collections, contentDir, getScope, requireRead, searchIndex, staticIndexPath } =
    deps;

  /**
   * A collection's documents as this caller sees them. Hosted, that is the
   * deployed files with the caller's own draft on top, so an agent reads back
   * what it just wrote with write_content.
   */
  async function currentDocs(
    name: string,
    collection: AnyCollection,
  ): Promise<{ docs: ProjectedDoc[]; deleted: Set<string> }> {
    // Only an identified caller has a draft; anyone else reads what is deployed.
    let actor: ReturnType<typeof deps.storeActor> | undefined;
    try {
      actor =
        deps.remoteStore?.overlay || deps.remoteStore?.entries ? deps.storeActor() : undefined;
    } catch {
      actor = undefined;
    }
    // A store that is the source of truth (the database) is read directly:
    // the checkout, if there is one, is only as current as the last pull.
    if (deps.remoteStore?.entries) {
      const files = await deps.remoteStore.entries(`${name}/`, actor);
      const docs = files
        .filter((file) => /\.mdx?$/.test(file.path))
        .map((file) => parseDocument(file.raw, collection, file.path))
        .sort((a, b) => a.slug.localeCompare(b.slug));
      return { docs, deleted: new Set() };
    }
    const docs = readCollectionDocs(contentDir, name, collection);
    const deleted = new Set<string>();
    const overlay = actor ? await deps.remoteStore?.overlay?.(actor) : undefined;
    if (!overlay || overlay.size === 0) return { docs, deleted };
    const byPath = new Map(docs.map((doc) => [doc.sourcePath, doc]));
    for (const [path, file] of overlay) {
      if (!path.startsWith(`${name}/`)) continue;
      if (file === null) {
        byPath.delete(path);
        deleted.add(path);
      } else byPath.set(path, parseDocument(file.raw, collection, path));
    }
    return { docs: [...byPath.values()].sort((a, b) => a.slug.localeCompare(b.slug)), deleted };
  }

  server.registerTool(
    "list_content",
    {
      title: "List documents in a collection",
      outputSchema: listContentOutput,
      annotations: READS,
      description:
        "List every document in a collection, read from the authored MDX files (git is the source of truth). Returns slug, sourcePath, and frontmatter data.",
      inputSchema: {
        collection: z.string().describe("Collection name, as returned by list_collections"),
      },
    },
    ({ collection: name }) =>
      guarded(
        async () => {
          requireRead("list_content");
          const collection = requireCollection(collections, name);
          const { docs } = await currentDocs(name, collection);
          return {
            collection: name,
            documents: docs.map((doc) => ({
              slug: doc.slug,
              sourcePath: doc.sourcePath,
              data: doc.data,
            })),
          };
        },
        (payload) => payload.documents.map((doc) => documentLink(branchId, name, doc.slug)),
      ),
  );

  server.registerTool(
    "get_content",
    {
      title: "Get one document",
      outputSchema: getContentOutput,
      annotations: READS,
      description:
        "Read a single document by collection + slug from the authored MDX files: validated frontmatter data, MDX body, and the file path to edit.",
      inputSchema: {
        collection: z.string().describe("Collection name"),
        slug: z.string().describe("Document slug (kebab-case)"),
      },
    },
    ({ collection: name, slug }) =>
      guarded(
        async () => {
          requireRead("get_content");
          const collection = requireCollection(collections, name);
          const current =
            deps.remoteStore?.overlay || deps.remoteStore?.entries
              ? await currentDocs(name, collection)
              : undefined;
          const drafted = current?.docs.find((candidate) => candidate.slug === slug);
          if (!drafted && deps.remoteStore?.entries) throw documentNotFound(name, slug);
          const doc = drafted ?? findDoc(contentDir, name, collection, slug);
          // Deleted in this caller's draft: gone for them, though still deployed.
          if (!drafted && current?.deleted.has(doc.sourcePath)) {
            throw new GraftError({
              code: "DOCUMENT_NOT_FOUND",
              message: `${name}/${slug} is deleted in your draft.`,
              fix: "It stays live until publish_drafts; discard_drafts with its path brings it back.",
              details: { collection: name, slug, sourcePath: doc.sourcePath },
            });
          }
          return {
            collection: name,
            slug: doc.slug,
            sourcePath: doc.sourcePath,
            data: doc.data,
            body: doc.body,
          };
        },
        // The document's own address, so a client that reached it by search or
        // by guesswork can pin it as context without constructing the URI.
        (payload) => [documentLink(branchId, name, payload.slug)],
      ),
  );

  server.registerTool(
    "search_content",
    {
      title: "Full-text search across content",
      outputSchema: searchContentOutput,
      annotations: READS,
      description:
        'Search authored content by words, "quoted phrases", `or`, and -exclusions (websearch syntax). Searches the branch\'s effective content in the compiled Postgres index — on a preview branch that includes documents inherited from parent branches, with branch overrides winning — so results are as fresh as the last compile (write_content compiles automatically); every hit carries the sourcePath of the file to edit. Ranking weights slug matches over frontmatter over body.',
      inputSchema: {
        query: z.string().describe('What to find, e.g. pricing "free tier" -enterprise'),
        collection: z
          .string()
          .optional()
          .describe("Restrict to one collection (default: all registered collections)"),
        limit: z.number().optional().describe("Max hits, best-ranked first (default 20)"),
      },
    },
    ({ query, collection: name, limit }) =>
      guarded(
        async () => {
          requireRead("search_content");
          if (name !== undefined) requireCollection(collections, name);
          // Cheap input gates first — an invalid query never pays scope resolution.
          assertSearchQuery(query);
          const collectionNames = name === undefined ? Object.keys(collections) : [name];
          // A static artifact is a single compiled branch, so its "chain" is just
          // this branch; Postgres searches the resolved chain (leaf-first), the
          // same effective content readContent serves: inherited parent docs are
          // found, branch overrides win, tombstones hide (P4.1 overlay semantics).
          const chain = staticIndexPath === undefined ? scopeChain(await getScope()) : [branchId];
          const hits = await searchIndex({ query, chain, collections: collectionNames, limit });
          return {
            branch: branchId,
            chain,
            query,
            hits: hits.map(({ row, rank, snippet }) => ({
              collection: row.collection,
              slug: row.slug,
              sourcePath: row.sourcePath,
              rank,
              snippet,
              data: row.data,
            })),
          };
        },
        // A hit already knows its collection and slug; the link saves the
        // client a get_content round trip to reach the document itself.
        (payload) => payload.hits.map((hit) => documentLink(branchId, hit.collection, hit.slug)),
      ),
  );
};

/** Authoring and deleting. Never registered on the public documentation mount. */
export const registerContentWriteTools: RegisterTools = (server, deps) => {
  const {
    branchId,
    checkContent,
    collections,
    contentDir,
    elicitApproval,
    functions,
    getDeleteHandler,
    options,
    projectContent,
    remoteStore,
    requireLiveWrite,
    requireScope,
    storeActor,
  } = deps;

  server.registerTool(
    "write_content",
    {
      title: "Write a document (create or update)",
      outputSchema: writeContentOutput,
      annotations: WRITES,
      description: writeContentDescription(deps.remoteStore?.kind),
      inputSchema: {
        collection: z.string().describe("Collection name"),
        slug: z
          .string()
          .describe("Document slug — kebab-case; becomes the filename and the URL segment"),
        data: z
          .record(z.string(), z.unknown())
          .describe("Frontmatter data; must satisfy the collection schema (see describe_schema)"),
        body: z.string().optional().describe("MDX body (markdown). Defaults to empty."),
      },
    },
    ({ collection: name, slug, data, body }) =>
      guarded(
        async () => {
          requireScope("write_content", "content:write");
          const collection = requireCollection(collections, name);

          if (collection.authority === "db-authoritative") {
            throw new GraftError({
              code: "AUTHORITY_MISMATCH",
              message: `Collection "${name}" is db-authoritative: its records live in Postgres, not as MDX files.`,
              fix: `Write this data through the collection's function endpoint (POST /api/fn/<name>, see llms.txt) instead of write_content. write_content is only for file-authoritative collections.`,
              details: { collection: name, authority: collection.authority },
            });
          }

          const frontmatterSlug = (data as Record<string, unknown>).slug;
          if (frontmatterSlug !== undefined && frontmatterSlug !== slug) {
            throw new GraftError({
              code: "INVALID_SLUG",
              message: `data.slug ("${String(frontmatterSlug)}") conflicts with the slug argument ("${slug}")`,
              fix: "Omit `slug` from data. The slug argument names the file and the document.",
              details: { slug, frontmatterSlug },
            });
          }

          assertSlugShape(slug, name);

          const sourcePath = `${name}/${slug}.mdx`;
          // Belt and braces, and the braces are load-bearing. The input schema
          // above rejects a slug with a path separator in it, but this is the
          // line that decides where bytes land, and `parseDocument` below is no
          // guard at all here: it validates `basename(sourcePath)`, so a slug of
          // "../../escaped" parses as the perfectly legal slug "escaped" while
          // the join walks two directories up. Verified before the fix by
          // writing outside contentDir and getting a success response.
          resolveContained(contentDir, sourcePath, {
            label: "document path",
          });
          // Updating an existing document must not rewrite frontmatter the author
          // (or an earlier agent) wrote — only a real data change re-serialises.
          // Content arriving over the wire is not operator-authored, and MDX is
          // code: rendering evaluates `{…}` and `import` as JavaScript on the
          // server. Refuse it here, before it is stored.
          const { assertSafeMdx } = await import("@usegraft/core/mdx");
          assertSafeMdx(body ?? "", { label: `${name}/${slug}` });

          if (remoteStore) {
            // Hosted: the write lands as a draft commit on this caller's own
            // branch, the same draft a hosted Studio editor gets. Nothing is
            // compiled, because a draft must not reach the live index; a human
            // publishes it with publish_drafts or from Studio.
            const actor = storeActor();
            const existing = await remoteStore.read(sourcePath, actor);
            const raw = composeDocument(existing?.raw, data as Record<string, unknown>, body ?? "");
            parseDocument(raw, collection, sourcePath);
            assertSlugFree(
              contentDir,
              name,
              collection,
              slug,
              sourcePath,
              remoteStore.entries ? await remoteStore.entries(`${name}/`, actor) : undefined,
            );
            // The version just read: a Studio save or another agent landing
            // in between is refused with CONTENT_CONFLICT, not overwritten.
            await remoteStore.write(sourcePath, raw, {
              actor,
              baseVersion: existing?.version ?? null,
            });
            const key = `${name}/${slug}`;
            const same = existing?.raw === raw;
            return {
              written: sourcePath,
              branch: branchId,
              gitSha: null,
              changes: {
                added: existing ? [] : [key],
                changed: existing && !same ? [key] : [],
                removed: [],
                unchanged: same ? 1 : 0,
              },
            };
          }

          // No draft store: this write compiles into the live index at once.
          requireLiveWrite("write_content");
          const result = await writingContent(contentDir, async () => {
            const files = new FilesystemStore(contentDir);
            const existing = await files.read(sourcePath);
            const raw = composeDocument(existing?.raw, data as Record<string, unknown>, body ?? "");
            // Validate before touching disk: schema + slug shape, same path compile uses.
            parseDocument(raw, collection, sourcePath);

            assertSlugFree(contentDir, name, collection, slug, sourcePath);
            // References too, before the file is written: a refusal leaves it as it was.
            await checkContent(new Map([[sourcePath, raw]]));

            // The version just read, as above: an edit saved during the checks,
            // by an editor or a `git pull`, is refused rather than overwritten.
            await files.write(sourcePath, raw, {
              actor: { id: "mcp" }, // a file has no author; git records one at commit
              baseVersion: existing?.version ?? null,
            });
            return projectContent([sourcePath]);
          });
          return {
            written: sourcePath,
            branch: branchId,
            gitSha: result.gitSha,
            changes: result.changes,
            ...(result.refresh ? { refresh: result.refresh } : {}),
          };
        },
        // Where the thing it just wrote now lives.
        () => [documentLink(branchId, name, slug)],
      ),
  );

  server.registerTool(
    "delete_content",
    {
      title: "Delete a document (human-gated)",
      annotations: DESTROYS,
      description:
        "Delete an authored document: removes <contentDir>/<collection>/<slug>.mdx and compiles, so the index soft-deletes it. DESTRUCTIVE and always human-gated — the first call files an approval and fails with its id; a human decides with `graft approve <id>` (or deny); then retry the SAME collection+slug with `approval: <id>` (the MCP form of the x-graft-approval header). Approvals are one-shot and bound to that exact input, and, when the content is not in a checkout, to the document as it was: if someone edits it after the approval, ask for a new one. On a server that has opted into elicited approvals AND a client that supports elicitation, you may instead be asked to confirm in-band and the call completes in one step — the gate is identical, only the way the human is reached differs, so do not treat either outcome as unusual. Git is the version history: commit the deletion afterwards if you have the server's checkout; remote callers can't and needn't — the checkout's operator owns the commit.",
      inputSchema: {
        collection: z.string().describe("Collection name"),
        slug: z.string().describe("Document slug to delete"),
        approval: z
          .string()
          .optional()
          .describe(
            "Approval id from a prior DESTRUCTIVE_OP_REQUIRES_APPROVAL response, after a human ran `graft approve <id>`.",
          ),
      },
    },
    ({ collection: name, slug, approval }) =>
      guarded(async () => {
        requireScope("delete_content", "content:write");
        const collection = requireCollection(collections, name);
        if (collection.authority === "db-authoritative") {
          throw new GraftError({
            code: "AUTHORITY_MISMATCH",
            message: `Collection "${name}" is db-authoritative: its records live in Postgres, not as MDX files.`,
            fix: "Delete records through the collection's typed functions (a destructive defineFunction over deleteRecord; see list_functions), not delete_content. delete_content is only for file-authoritative collections.",
            details: { collection: name, authority: collection.authority },
          });
        }
        // Before findDoc, and before the approval: a malformed slug should not
        // reach a human as a pending decision.
        assertSlugShape(slug, name);
        // Fail fast on a missing document — never file an approval a human
        // would review for nothing.
        // In a store, the approval is for this version of it: once someone
        // edits the document, the approval no longer matches and a person is
        // asked again. In a checkout, git has the history.
        let version: string | undefined;
        if (remoteStore) {
          const actor = deps.storeActor();
          ({ version } = await documentInStore(
            remoteStore,
            contentDir,
            name,
            collection,
            slug,
            actor,
          ));
        } else findDoc(contentDir, name, collection, slug);

        const { data, correlationId } = await invokeFunctionWithApproval(
          getDeleteHandler(),
          "delete_content",
          { collection: name, slug, ...(version ? { version } : {}) },
          { credential: options.defaultAuthorization, approval },
          elicitApproval,
        );
        return { ...(data as Record<string, unknown>), correlationId };
      }),
  );
};

/** What write_content does, told for the store this server writes to. */
function writeContentDescription(store: string | undefined): string {
  const head =
    "Author or update a document: validates the data against the collection schema and returns exactly what changed.";
  if (store === "database") {
    return `${head} This project keeps its content in the database: the write is an unpublished draft (gitSha is null), shared with everyone editing the document, and it goes live only through publish_drafts. No file is written.`;
  }
  if (store !== undefined) {
    return `${head} The write is an unpublished draft on your own branch (gitSha is null); nothing is compiled, and it goes live only through publish_drafts.`;
  }
  return `${head} Writes <contentDir>/<collection>/<slug>.mdx and compiles the content tree into the database. When the server is set up to refresh the app and the write changed content, the result also carries \`refresh\`; \`ok: false\` means the write landed but the site may show the old copy, so tell the human and do not retry the write. Git is the version history: commit the file afterwards if you have the server's checkout; remote callers can't and needn't — the checkout's operator owns the commit.`;
}
