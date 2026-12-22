/**
 * Editing one entry: a page with its title, its fields and its content.
 *
 * The safety rules the old editor earned stay exactly as they were, now
 * pointed at the store-backed API:
 *
 * - a document that is opened and not edited is never written (edit intent,
 *   then a structural no-op check before any save);
 * - a save's identity comes from the snapshot its bytes were loaded with, so a
 *   pending save can never land on the next document;
 * - the body is only edited rich when the rich editor proves it would not
 *   rewrite it; otherwise it is edited as source, beside the same form.
 *
 * New on top: every save carries the version it was read at, so a change
 * made elsewhere (another tab, another editor, an agent over MCP) is reported
 * instead of overwritten, and validation runs before a save rather than after.
 */
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import type {
  EntryDto,
  EntryStatus,
  PublishResultDto,
  SaveEntryResult,
  VersionDto,
} from "../../editor-types";
import type { SchemaFieldDto } from "../../types";
import { useConfirm } from "../components/ui/confirm";
import { Inspector, useInspector } from "../components/inspector";
import { Tooltip } from "../components/ui/tooltip";
import { Button, ReasonedButton } from "../components/ui/button";
import { listHref } from "../lib/route";
import { FieldRow } from "../components/fields";
import {
  IconBack,
  IconCode,
  IconDuplicate,
  IconLink,
  IconInspector,
  IconMore,
  IconPlus,
  IconRevert,
  IconTrash,
  IconWarning,
} from "../components/icons";
import { Skeleton } from "../components/primitives";
import { DocumentSkeleton } from "../components/skeletons";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { ApiError, api, plainError, qs } from "../lib/api";
import { useAutosave } from "../lib/autosave";
import { labelOf, problemsFromServer, problemsIn, titleField } from "../lib/fields";
import { compareRoundTrip, describeFidelity, type FidelityResult } from "../lib/fidelity";
import { relativeTime } from "../lib/format";
import { canInsert, subscribeInserter } from "../lib/editor-insert";
import { shortcut } from "../lib/keys";
import { entryDraftBody } from "../lib/reviewed";
import { buildForm, composeData, sameValue } from "../lib/schema-form";
import {
  actionWord,
  collectionLabel,
  deletionNote,
  doneWord,
  PUBLISH_NEEDS_EDITOR,
  publishVerb,
  singular,
  useCanPublish,
  useStudio,
} from "../lib/studio";
import { ErrorBoundary } from "../components/error-boundary";
import { StatusLabel } from "./collection";

// Milkdown and CodeMirror are most of Studio's JavaScript. They load when an
// entry opens, not with the app, so the list and home appear first.
const MdxEditor = lazy(() =>
  import("../components/editor").then((module) => ({ default: module.MdxEditor })),
);
const RichEditor = lazy(() =>
  import("../components/rich-editor").then((module) => ({ default: module.RichEditor })),
);

/**
 * An editor loaded on demand. Its loading state is the canvas, already the
 * right shape; if its code can't be fetched, only this slot says so, and the
 * entry's fields keep working.
 */
function EditorSlot({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary scope="editor">
      <Suspense fallback={<EditorLoading />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

/** Where an editor appears while its code loads: the canvas, already the right shape. */
function EditorLoading() {
  return (
    <div className="editor-loading" role="group" aria-busy="true" aria-label="Loading the editor">
      <Skeleton rows={4} />
    </div>
  );
}

type Mode = "form" | "source";

export function EntryView({ collection, slug }: { collection: string; slug: string }) {
  const { schema, workspace, drafts, publish, navigate, openPublish, blocks, openBlockPicker } =
    useStudio();
  const confirm = useConfirm();
  const [inspectorOpen, toggleInspector, setInspectorOpen] = useInspector();
  const fields = useMemo<SchemaFieldDto[]>(
    () => schema.data?.collections.find((c) => c.name === collection)?.fields ?? [],
    [schema.data, collection],
  );
  const headline = titleField(fields);
  const canWrite = workspace.data ? workspace.data.canWrite : true;
  const canPublish = useCanPublish();
  const remote = workspace.data?.storage === "github";

  const [entry, setEntry] = useState<EntryDto | null>(null);
  // A deleted entry shows its published copy, to read or restore, not to edit.
  // Judged from the drafts list, which every publish and discard refreshes,
  // so restoring from the Publish sheet makes the page editable again.
  const deletedInDraft = drafts.data
    ? drafts.data.changes.some((change) => change.path === entry?.path && change.kind === "deleted")
    : entry?.status === "deleted";
  const readOnly = !canWrite || deletedInDraft;
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  const [body, setBody] = useState("");
  const [raw, setRaw] = useState("");
  const [mode, setMode] = useState<Mode>("form");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [serverProblems, setServerProblems] = useState<Map<string, string>>(new Map());
  const [conflict, setConflict] = useState(false);
  const [fidelity, setFidelity] = useState<FidelityResult | null>(null);
  const [showAllProblems, setShowAllProblems] = useState(false);
  // Hooks stay above the early returns below.
  const editorReady = useSyncExternalStore(subscribeInserter, canInsert, () => false);

  const form = useMemo(() => buildForm(fields, entry?.data ?? {}), [fields, entry]);
  const data = useMemo(
    () => (entry ? composeData(entry.data, edits, form) : {}),
    [entry, edits, form],
  );
  const localProblems = useMemo(() => problemsIn(fields, data), [fields, data]);
  const problems = useMemo(() => {
    const out = new Map(localProblems);
    for (const [path, message] of serverProblems) out.set(path, message);
    return out;
  }, [localProblems, serverProblems]);

  // Problems are shown for fields someone touched, and for all of them once a
  // save was blocked: a new entry should not open covered in red.
  const touched = useRef(new Set<string>());
  const visibleProblems = useMemo(() => {
    if (showAllProblems) return problems;
    const out = new Map<string, string>();
    for (const [path, message] of problems) {
      if (touched.current.has(path.split(".")[0] ?? path)) out.set(path, message);
    }
    return out;
  }, [problems, showAllProblems]);

  /* ---- loading --------------------------------------------------------- */

  const seq = useRef(0);
  // What the server last confirmed, updated the moment a save lands rather
  // than on the next render, so a save queued behind it sends the new version.
  const saved = useRef<EntryDto | null>(null);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setLoadError(null);
    setFidelity(null);
    try {
      const next = await api<EntryDto>(`/entry${qs({ collection, slug })}`);
      if (mine !== seq.current) return;
      saved.current = next;
      setEntry(next);
      setEdits({});
      setBody(next.body);
      setRaw(next.raw);
      setServerProblems(new Map());
      setConflict(false);
      touched.current = new Set();
      setShowAllProblems(false);
    } catch (error) {
      if (mine !== seq.current) return;
      setEntry(null);
      setLoadError(plainError(error));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [collection, slug]);

  /* ---- saving ---------------------------------------------------------- */

  const latest = useRef({ edits, data, body, raw, mode, localProblems, conflict });
  latest.current = { edits, data, body, raw, mode, localProblems, conflict };

  const persist = useCallback(
    async (force = false) => {
      const snap = latest.current;
      const base = saved.current;
      if (!base || readOnly) return;
      if (snap.conflict && !force) return;
      // Identity from what the bytes were loaded from, never from the route.
      const { collection: name, slug: id, version } = base;

      const changed =
        snap.mode === "source"
          ? snap.raw !== base.raw
          : snap.body !== base.body || !sameValue(snap.data, base.data);
      if (!changed) return;
      if (snap.mode === "form" && snap.localProblems.size > 0) {
        setShowAllProblems(true);
        throw new Error(
          `Fix ${snap.localProblems.size === 1 ? "1 field" : `${snap.localProblems.size} fields`} to save`,
        );
      }

      try {
        const result = await api<SaveEntryResult>("/entry", {
          method: "PUT",
          body: JSON.stringify({
            collection: name,
            slug: id,
            ...(snap.mode === "source" ? { raw: snap.raw } : { data: snap.data, body: snap.body }),
            ...(force ? {} : { baseVersion: version }),
          }),
        });
        setServerProblems(new Map());
        setConflict(false);
        // What was just written becomes what later saves compare against.
        const next: EntryDto = {
          ...base,
          ...(snap.mode === "source" ? { raw: snap.raw } : { data: snap.data, body: snap.body }),
          version: result.version,
          status: result.status,
        };
        if (saved.current === base) saved.current = next;
        setEntry((prev) => (prev && prev.collection === name && prev.slug === id ? next : prev));
        // Keep edits made while this save was in flight; they are the next save.
        if (snap.mode === "form") {
          setEdits((prev) => {
            const kept: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(prev)) {
              if (!(key in snap.edits) || snap.edits[key] !== value) kept[key] = value;
            }
            return kept;
          });
        }
        drafts.refresh();
      } catch (error) {
        if (error instanceof ApiError && error.code === "CONTENT_CONFLICT") {
          setConflict(true);
          throw new Error("Changed elsewhere");
        }
        if (error instanceof ApiError && Array.isArray(error.details?.issues)) {
          setShowAllProblems(true);
          setServerProblems(
            problemsFromServer(
              fields,
              snap.data,
              error.details.issues as { path?: (string | number)[]; message?: string }[],
            ),
          );
        }
        throw new Error(plainError(error));
      }
    },
    [readOnly, drafts, fields],
  );

  const autosave = useAutosave({
    save: () => persist(false),
    enabled: !readOnly,
    delay: remote ? 2000 : 900,
  });

  // Flush the old entry before opening the next, so a pending edit never
  // lands on the wrong file.
  const previous = useRef<string | null>(null);
  useEffect(() => {
    const key = `${collection}/${slug}`;
    if (previous.current && previous.current !== key) void autosave.flush().catch(() => {});
    previous.current = key;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- autosave is new each render; only opening another entry should flush it
  }, [collection, slug, load]);

  // Restored somewhere else (the Publish sheet, another tab): what is loaded is
  // the published copy with no draft version, so load the live one to edit.
  const staleDeleted = entry?.status === "deleted" && !deletedInDraft;
  useEffect(() => {
    if (staleDeleted) void load();
  }, [staleDeleted, load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void autosave.flush().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [autosave]);

  const setField = (key: string, value: unknown): void => {
    touched.current.add(key);
    setEdits((prev) => ({ ...prev, [key]: value }));
    autosave.touch();
  };

  /* ---- actions --------------------------------------------------------- */

  async function switchMode(next: Mode): Promise<void> {
    if (next === mode) return;
    try {
      await autosave.flush();
    } catch {
      return; // the flush said why; staying put keeps the buffer honest
    }
    await load();
    setMode(next);
  }

  async function publishThis(): Promise<void> {
    if (!entry) return;
    try {
      await autosave.flush();
      const result = await api<PublishResultDto>("/drafts/publish", {
        method: "POST",
        // The draft version the editor holds after the flush: a draft
        // rewritten by someone else since is refused.
        body: JSON.stringify(entryDraftBody(entry.path, saved.current?.version)),
      });
      toast.success(
        result.action === "review"
          ? "Submitted for review"
          : result.action === "commit"
            ? "Committed"
            : "Published",
        {
          description:
            result.action === "publish"
              ? result.live
                ? "It’s live on the site now."
                : "The site updates when it redeploys."
              : undefined,
          ...(result.review?.url
            ? {
                action: { label: "View", onClick: () => window.open(result.review?.url, "_blank") },
              }
            : {}),
        },
      );
      drafts.refresh();
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.code === "CONTENT_CONFLICT") {
        openPublish();
        return;
      }
      toast.error(plainError(error));
    }
  }

  async function restoreThis(): Promise<void> {
    if (!entry) return;
    try {
      await api("/drafts/discard", {
        method: "POST",
        // Only while it is still deleted, not over what someone wrote since.
        body: JSON.stringify({ paths: [entry.path], expected: { [entry.path]: null } }),
      });
      drafts.refresh();
      toast.success("Restored");
      await load();
    } catch (error) {
      toast.error(plainError(error));
    }
  }

  async function discardThis(): Promise<void> {
    if (status === "deleted") return restoreThis();
    if (!entry) return;
    const ok = await confirm({
      kind: "discard",
      title: `Discard your changes to this ${singular(collection)}?`,
      body: `Your edits are thrown away. The ${doneWord(drafts.data?.publish)} version stays as it is.`,
      action: "Discard changes",
    });
    if (!ok) return;
    // Let a save under way land first, so the version sent is the last one. A
    // save that is refused changed nothing, and there is nothing to wait for.
    await autosave.flush().catch(() => undefined);
    try {
      await api("/drafts/discard", {
        method: "POST",
        // A draft someone else has saved since is theirs too, and is refused.
        body: JSON.stringify(entryDraftBody(entry.path, saved.current?.version)),
      });
      drafts.refresh();
      if (entry.status === "new") {
        toast.success("Draft discarded");
        navigate({ view: "collection", collection });
      } else {
        toast.success(`Back to the ${doneWord(drafts.data?.publish)} version`);
        await load();
      }
    } catch (error) {
      toast.error(plainError(error));
    }
  }

  async function restoreVersion(versionRaw: string, from: VersionDto): Promise<void> {
    const ok = await confirm({
      kind: "discard",
      title: "Restore this version?",
      body: `The ${singular(collection)} goes back to how it was ${relativeTime(from.at)}, as a draft. Nothing on the site changes until you ${actionWord(drafts.data?.publish)} it.`,
      action: "Restore version",
    });
    if (!ok) return;
    try {
      await autosave.flush();
    } catch {
      return; // the flush said why
    }
    const base = saved.current;
    if (!base) return;
    try {
      await api<SaveEntryResult>("/entry", {
        method: "PUT",
        body: JSON.stringify({
          collection: base.collection,
          slug: base.slug,
          raw: versionRaw,
          baseVersion: base.version,
        }),
      });
      drafts.refresh();
      await load();
      toast.success("Restored as a draft");
    } catch (error) {
      toast.error(plainError(error));
    }
  }

  async function duplicate(): Promise<void> {
    try {
      await autosave.flush();
      const copy = await api<SaveEntryResult>("/entry/duplicate", {
        method: "POST",
        body: JSON.stringify({ collection, slug }),
      });
      drafts.refresh();
      toast.success("Duplicated");
      navigate({ view: "entry", collection, slug: copy.slug });
    } catch (error) {
      toast.error(plainError(error));
    }
  }

  async function remove(): Promise<void> {
    if (!entry) return;
    const name = String(entry.data[headline?.name ?? "title"] ?? slug);
    const ok = await confirm({
      kind: "delete",
      title: `Delete “${name}”?`,
      body:
        entry.status === "new"
          ? `It was never ${doneWord(drafts.data?.publish)}, so it goes for good.`
          : `${deletionNote(drafts.data?.publish)} Undo is offered for a few seconds after.`,
      action: `Delete ${singular(collection)}`,
    });
    if (!ok) return;
    try {
      // Land any pending save first, so the delete sends the latest version
      // and the undo below brings back the latest draft.
      await autosave.flush();
      const snapshot = saved.current ?? entry;
      await api("/entry", {
        method: "DELETE",
        body: JSON.stringify({ collection, slug, baseVersion: snapshot.version }),
      });
      drafts.refresh();
      navigate({ view: "collection", collection });
      toast.success(`${name} deleted`, {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () => {
            // An entry with unpublished edits comes back with them, written
            // again from what we held. An unchanged one comes back by
            // discarding the deletion. One never published is created again.
            const undo =
              snapshot.status === "new"
                ? api("/entry", {
                    method: "POST",
                    body: JSON.stringify({
                      collection,
                      slug,
                      data: snapshot.data,
                      body: snapshot.body,
                    }),
                  })
                : snapshot.status === "changed"
                  ? api("/entry", {
                      method: "PUT",
                      // Only while it is still deleted: a draft someone wrote
                      // since is newer than this snapshot, and is refused.
                      body: JSON.stringify({
                        collection,
                        slug,
                        data: snapshot.data,
                        body: snapshot.body,
                        baseVersion: null,
                      }),
                    })
                  : api("/drafts/discard", {
                      method: "POST",
                      body: JSON.stringify({
                        paths: [snapshot.path],
                        expected: { [snapshot.path]: null },
                      }),
                    });
            void undo
              .then(() => {
                drafts.refresh();
                navigate({ view: "entry", collection, slug });
              })
              .catch((error: unknown) => toast.error(plainError(error)));
          },
        },
      });
    } catch (error) {
      toast.error(plainError(error));
    }
  }

  /* ---- render ---------------------------------------------------------- */

  if (loading && !entry) {
    return (
      <div className="entry">
        <div className="page">
          <DocumentSkeleton />
        </div>
      </div>
    );
  }
  if (loadError || !entry) {
    return (
      <div className="entry">
        <div className="page page-empty">
          <p className="page-empty-title">This entry can’t be opened.</p>
          <p className="muted">{loadError}</p>
          <Button type="button" onClick={() => navigate({ view: "collection", collection })}>
            Back to {collectionLabel(collection).toLowerCase()}
          </Button>
        </div>
      </div>
    );
  }

  // Status follows the drafts list, which every save and publish refreshes,
  // so publishing from the sheet updates this bar without a reload.
  const draft = drafts.data?.changes.find((change) => change.path === entry.path);
  const status: EntryStatus = drafts.data
    ? draft
      ? draft.kind === "added"
        ? "new"
        : draft.kind === "deleted"
          ? "deleted"
          : "changed"
      : "published"
    : entry.status;
  const others = fields.filter((field) => field !== headline);
  const bodyAsSource = fidelity !== null && !fidelity.lossless;
  const action = publish;
  const saveLabel = saveText(
    autosave.state,
    autosave.error,
    localProblems.size,
    conflict,
    readOnly,
  );

  return (
    <div className="entry" data-inspector={inspectorOpen ? "open" : undefined}>
      <div className="entry-main">
        <div className="entry-bar">
          <nav className="entry-crumbs" aria-label="Breadcrumb">
            <a
              href={listHref(collection)}
              className="crumb"
              aria-label={collectionLabel(collection)}
            >
              <IconBack size={14} aria-hidden="true" />
              <span className="crumb-label">{collectionLabel(collection)}</span>
            </a>
            <span className="crumb-sep" aria-hidden="true">
              /
            </span>
            <span className="crumb" aria-current="page">
              {String(entry.data[headline?.name ?? "title"] ?? slug) || slug}
            </span>
          </nav>
          <StatusLabel
            status={status}
            conflict={draft?.conflict ?? entry.conflict}
            action={drafts.data?.publish}
          />
          <span
            className="save"
            data-state={conflict ? "conflict" : autosave.state}
            aria-live="polite"
          >
            {saveLabel}
          </span>
          <span className="entry-bar-spacer" />
          <Menu>
            <Tooltip label="More actions">
              <MenuTrigger className="icon-btn" aria-label="More actions">
                <IconMore />
              </MenuTrigger>
            </Tooltip>
            <MenuContent align="end">
              <MenuItem onClick={() => void switchMode(mode === "form" ? "source" : "form")}>
                <IconCode />
                <span className="menu-item-label">
                  {mode === "form" ? "Edit source" : "Edit as form"}
                </span>
              </MenuItem>
              <MenuItem disabled={readOnly} onClick={() => void duplicate()}>
                <IconDuplicate />
                <span className="menu-item-label">Duplicate</span>
              </MenuItem>
              <MenuItem
                onClick={() => {
                  void navigator.clipboard?.writeText(window.location.href);
                  toast.success("Link copied");
                }}
              >
                <IconLink />
                <span className="menu-item-label">Copy link</span>
              </MenuItem>
              {status !== "published" ? (
                <MenuItem disabled={!canWrite} onClick={() => void discardThis()}>
                  <IconRevert />
                  <span className="menu-item-label">
                    {status === "deleted" ? "Restore" : "Discard changes"}
                  </span>
                </MenuItem>
              ) : null}
              <MenuSeparator />
              <MenuItem
                disabled={readOnly}
                className="menu-item-danger"
                onClick={() => void remove()}
              >
                <IconTrash />
                <span className="menu-item-label">Delete {singular(collection)}</span>
              </MenuItem>
            </MenuContent>
          </Menu>
          <Tooltip label={`${inspectorOpen ? "Hide" : "Show"} details (${shortcut("\\")})`}>
            <button
              type="button"
              className="icon-btn"
              aria-label={inspectorOpen ? "Hide details" : "Show details"}
              aria-pressed={inspectorOpen}
              aria-keyshortcuts={"Meta+\\ Control+\\"}
              onClick={toggleInspector}
            >
              <IconInspector />
            </button>
          </Tooltip>
          <ReasonedButton
            className="entry-bar-publish"
            variant="primary"
            size="sm"
            disabled={!canWrite || autosave.state === "saving"}
            reason={
              !canPublish
                ? PUBLISH_NEEDS_EDITOR
                : status === "published"
                  ? `No draft to ${actionWord(action)}`
                  : undefined
            }
            onClick={() => void publishThis()}
          >
            {action === "review" ? "Submit" : publishVerb(action)}
          </ReasonedButton>
        </div>

        {/* Mounted before its text, so a screen reader announces the banner when it appears. */}
        <div role="status">
          {status === "deleted" && !conflict ? (
            <div className="banner" data-tone="conflict">
              <IconWarning size={14} />
              <span>
                You deleted this {singular(collection)}. {deletionNote(action)}
              </span>
              <Button
                type="button"
                size="sm"
                disabled={!canWrite}
                onClick={() => void restoreThis()}
              >
                Restore
              </Button>
            </div>
          ) : null}
        </div>

        {conflict ? (
          <div className="banner" data-tone="conflict" role="alert">
            <IconWarning size={14} />
            <span>
              This {singular(collection)} was changed somewhere else after you opened it. Your edits
              are still here, not saved.
            </span>
            <Button type="button" size="sm" onClick={() => void load()}>
              Load their version
            </Button>
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={() => {
                void persist(true)
                  .then(() => toast.success("Saved your version"))
                  .catch((error: unknown) => toast.error(plainError(error)));
              }}
            >
              Keep mine
            </Button>
          </div>
        ) : null}

        <div className="page-scroll">
          <article className="page" aria-label={`Editing ${collectionLabel(collection)}`}>
            {mode === "source" ? (
              <>
                <p className="page-kicker">Source</p>
                <p className="muted page-note">
                  The file exactly as stored, frontmatter included. Saves are checked against the
                  schema the same way.
                </p>
                <div className="page-source">
                  <EditorSlot>
                    <MdxEditor
                      value={raw}
                      readOnly={readOnly}
                      showLineNumbers
                      ariaLabel="Entry source"
                      onChange={(next) => {
                        setRaw(next);
                        autosave.touch();
                      }}
                    />
                  </EditorSlot>
                </div>
              </>
            ) : (
              <>
                {headline ? (
                  <TitleInput
                    label={labelOf(headline)}
                    value={String(data[headline.name] ?? "")}
                    placeholder={`Untitled ${singular(collection)}`}
                    readOnly={readOnly}
                    problem={visibleProblems.get(headline.name)}
                    onChange={(next) => setField(headline.name, next)}
                  />
                ) : null}
                <p className="page-slug">
                  <span className="muted">{collection}/</span>
                  {slug}
                </p>

                {others.length > 0 ? (
                  <div className="form-grid">
                    {others.map((field) => (
                      <FieldRow
                        key={field.name}
                        field={field}
                        value={data[field.name]}
                        path={field.name}
                        problems={visibleProblems}
                        disabled={readOnly}
                        onChange={(next) => setField(field.name, next)}
                      />
                    ))}
                  </div>
                ) : null}

                <section className="page-body" aria-label="Content">
                  <div className="page-body-head">
                    <h2 className="page-section">Content</h2>
                    {bodyAsSource ? <span className="page-body-mode">Markdown</span> : null}
                  </div>
                  {bodyAsSource ? (
                    <p className="notice" data-tone="warn">
                      <IconWarning size={14} />
                      <span>{describeFidelity(fidelity)}</span>
                    </p>
                  ) : null}
                  {bodyAsSource ? (
                    <EditorSlot>
                      <MdxEditor
                        value={body}
                        readOnly={readOnly}
                        ariaLabel="Content as markdown"
                        onChange={(next) => {
                          setBody(next);
                          autosave.touch();
                        }}
                      />
                    </EditorSlot>
                  ) : (
                    <EditorSlot>
                      <RichEditor
                        key={`${collection}/${slug}`}
                        value={entry.body}
                        readOnly={readOnly}
                        onFidelity={(roundTripped) =>
                          setFidelity(compareRoundTrip(entry.body, roundTripped))
                        }
                        onChange={(next) => {
                          setBody(next);
                          autosave.touch();
                        }}
                      />
                    </EditorSlot>
                  )}
                  {!bodyAsSource && !readOnly && blocks.length > 0 ? (
                    <Button
                      variant="outline"
                      className="add-block"
                      // The editor takes inserts only once it has loaded.
                      disabled={!editorReady}
                      onClick={() => openBlockPicker({ at: "end" })}
                    >
                      <IconPlus />
                      Add a block
                    </Button>
                  ) : null}
                </section>
              </>
            )}
          </article>
        </div>
      </div>
      {inspectorOpen ? (
        <Inspector
          path={entry.path}
          slug={slug}
          status={status}
          version={entry.version}
          fields={fields}
          workspace={workspace.data}
          action={action}
          canRestore={!readOnly}
          onRestore={(versionRaw, from) => void restoreVersion(versionRaw, from)}
          onClose={() => setInspectorOpen(false)}
        />
      ) : null}
    </div>
  );
}

function saveText(
  state: string,
  error: string | null,
  problemCount: number,
  conflict: boolean,
  readOnly: boolean,
): string {
  if (readOnly) return "View only";
  if (conflict) return "Not saved";
  if (state === "saving") return "Saving…";
  if (state === "dirty")
    return problemCount > 0
      ? `Fix ${problemCount === 1 ? "1 field" : `${problemCount} fields`} to save`
      : "Unsaved";
  if (state === "error") return error ?? "Not saved";
  if (state === "saved") return "Saved";
  return "Saved";
}

/** The headline, in the face the site publishes with, growing with its text. */
function TitleInput({
  label,
  value,
  placeholder,
  readOnly,
  problem,
  onChange,
}: {
  label: string;
  value: string;
  placeholder: string;
  readOnly: boolean;
  problem: string | undefined;
  onChange: (next: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <div className="page-title-wrap" data-invalid={problem ? "" : undefined}>
      <textarea
        ref={ref}
        className="page-title"
        rows={1}
        value={value}
        placeholder={placeholder}
        readOnly={readOnly}
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))}
      />
      {problem ? (
        <p className="fr-problem" role="alert">
          <IconWarning size={14} />
          <span>{problem}</span>
        </p>
      ) : null}
    </div>
  );
}
