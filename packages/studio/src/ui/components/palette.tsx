import { Command } from "cmdk";
import { useEffect, useRef, useState } from "react";
import type { EditorComponentSpec } from "@usegraft/core/contracts";
import type { EntryList, EntrySummary } from "../../editor-types";
import { api, qs } from "../lib/api";
import { canInsert } from "../lib/editor-insert";
import type { DevView } from "../lib/route";
import {
  collectionLabel,
  editableCollections,
  publishVerb,
  singular,
  useStudio,
} from "../lib/studio";
import {
  IconAgents,
  IconInbox,
  IconMedia,
  IconBranches,
  IconChanges,
  IconComponentBlock,
  IconFile,
  IconHistory,
  IconHome,
  IconOverview,
  IconPlus,
  IconSearch,
  IconSchema,
  IconSettings,
  type IconComponent,
} from "./icons";
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog";

const DEVELOPER: Array<[DevView, string, IconComponent]> = [
  ["overview", "Health", IconOverview],
  ["schema", "Schema", IconSchema],
  ["history", "History", IconHistory],
  ["branches", "Branches", IconBranches],
  ["agents", "Agents", IconAgents],
  ["settings", "Settings", IconSettings],
];

/**
 * ⌘K: find any entry by name, jump anywhere, create, publish.
 *
 * Entry search goes to the server (each collection's `/entries?q=`), so it
 * works the same on a catalog of fifty or five thousand. Deliberately
 * unanimated: it is opened by keyboard many times a session, and an entrance
 * transition on a keyboard action reads as lag however short.
 */
export function CommandPalette({
  open,
  onOpenChange,
  components,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The blocks an editor can add: declarations with a snippet. */
  components: readonly EditorComponentSpec[];
}) {
  const { schema, drafts, publish, workspace, navigate, openPublish, openCreate, openBlockPicker } =
    useStudio();
  const user = workspace.data?.user;
  const canManageAgents = workspace.data ? !user || user.scopes.includes("studio:settings") : false;
  const collections = editableCollections(schema.data);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<EntrySummary[]>([]);
  // Set when a command hands over to another dialog (the block picker), so
  // closing leaves focus to that dialog instead of returning it to the page.
  const handedOver = useRef(false);

  useEffect(() => {
    if (!open) setQuery("");
    else handedOver.current = false;
  }, [open]);

  useEffect(() => {
    const term = query.trim();
    // Drop the last search's hits at once: each item's value carries the
    // current query, so a stale hit would look like a match for this one.
    setHits([]);
    if (!open || term.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.all(
        collections.map((collection) =>
          api<EntryList>(`/entries${qs({ collection: collection.name, q: term, limit: 6 })}`)
            .then((list) => list.items)
            .catch(() => [] as EntrySummary[]),
        ),
      ).then((groups) => !cancelled && setHits(groups.flat()));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- collections derives from schema.data, which is the dependency
  }, [query, open, schema.data]);

  // Recomputed on open: whether an editor is mounted changes as the person
  // moves around, and `canInsert()` is not React state.
  const insertable = open && canInsert() ? components : [];
  const unpublished = drafts.data?.changes.length ?? 0;

  const go = (fn: () => void): void => {
    fn();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="palette" close={false} finalFocus={() => !handedOver.current}>
        <DialogTitle className="sr-only">Search and commands</DialogTitle>
        <Command label="Search and commands" loop shouldFilter={true}>
          <div className="palette-input">
            <IconSearch />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Find an entry, or type a command"
            />
          </div>
          <Command.List className="palette-list">
            <Command.Empty className="palette-empty">
              {query.trim().length < 2 ? "Type to search." : "Nothing matches."}
            </Command.Empty>

            {/* Always mounted, titled only while it has hits. Each hit's value
                carries the query, so a keystroke reschedules cmdk's group sort;
                if this group unmounted in the same moment (hits are cleared on
                every keystroke), that sort read a group cmdk had already
                dropped and the whole Studio crashed. */}
            <Command.Group
              heading={hits.length > 0 ? "Entries" : undefined}
              className="palette-group"
            >
              {hits.map((hit) => (
                <Command.Item
                  key={hit.path}
                  value={`${hit.title} ${hit.slug} ${hit.collection} ${query}`}
                  className="palette-item"
                  onSelect={() =>
                    go(() =>
                      navigate({ view: "entry", collection: hit.collection, slug: hit.slug }),
                    )
                  }
                >
                  <IconFile />
                  <span className="palette-item-label">{hit.title}</span>
                  <span className="palette-item-hint">{collectionLabel(hit.collection)}</span>
                </Command.Item>
              ))}
            </Command.Group>

            {insertable.length > 0 ? (
              <Command.Group heading="Add a block" className="palette-group">
                {insertable.map((spec) => (
                  <Command.Item
                    key={spec.component}
                    value={`add block insert ${spec.component} ${spec.label ?? ""}`}
                    className="palette-item"
                    onSelect={() =>
                      go(() => {
                        // The picker shows the block's example and how to use
                        // it before anything lands in the text.
                        handedOver.current = true;
                        openBlockPicker({ at: "selection", component: spec.component });
                      })
                    }
                  >
                    <IconComponentBlock />
                    <span className="palette-item-label">{spec.label ?? spec.component}</span>
                    <span className="palette-item-hint">Add at the cursor</span>
                  </Command.Item>
                ))}
              </Command.Group>
            ) : null}

            <Command.Group heading="Go to" className="palette-group">
              <Command.Item
                value="go home"
                className="palette-item"
                onSelect={() => go(() => navigate({ view: "home" }))}
              >
                <IconHome />
                <span className="palette-item-label">Home</span>
              </Command.Item>
              <Command.Item
                value="go inbox approvals reviews"
                className="palette-item"
                onSelect={() => go(() => navigate({ view: "inbox" }))}
              >
                <IconInbox />
                <span className="palette-item-label">Inbox</span>
              </Command.Item>
              <Command.Item
                value="go media images files uploads"
                className="palette-item"
                onSelect={() => go(() => navigate({ view: "media" }))}
              >
                <IconMedia />
                <span className="palette-item-label">Media</span>
              </Command.Item>
              {collections.map((collection) => (
                <Command.Item
                  key={collection.name}
                  value={`go ${collection.name}`}
                  className="palette-item"
                  onSelect={() =>
                    go(() => navigate({ view: "collection", collection: collection.name }))
                  }
                >
                  <IconFile />
                  <span className="palette-item-label">{collectionLabel(collection.name)}</span>
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group heading="Create" className="palette-group">
              {collections.map((collection) => (
                <Command.Item
                  key={collection.name}
                  value={`new create ${singular(collection.name)}`}
                  className="palette-item"
                  onSelect={() => go(() => openCreate(collection.name))}
                >
                  <IconPlus />
                  <span className="palette-item-label">New {singular(collection.name)}</span>
                </Command.Item>
              ))}
            </Command.Group>

            <Command.Group heading="Drafts" className="palette-group">
              <Command.Item
                value="publish review changes commit"
                className="palette-item"
                onSelect={() => go(openPublish)}
              >
                <IconChanges />
                <span className="palette-item-label">{publishVerb(publish)}…</span>
                <span className="palette-item-hint">
                  {unpublished === 0
                    ? "No drafts"
                    : `${unpublished} ${unpublished === 1 ? "draft" : "drafts"}`}
                </span>
              </Command.Item>
            </Command.Group>

            <Command.Group heading="Developer" className="palette-group">
              {DEVELOPER.filter(([view]) => view !== "agents" || canManageAgents).map(
                ([view, label, Icon]) => (
                  <Command.Item
                    key={view}
                    value={`developer ${label} ${view}`}
                    className="palette-item"
                    onSelect={() => go(() => navigate({ view }))}
                  >
                    <Icon />
                    <span className="palette-item-label">{label}</span>
                  </Command.Item>
                ),
              )}
            </Command.Group>
          </Command.List>
          <div className="palette-foot">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd>
              Move
            </span>
            <span>
              <kbd>↵</kbd>
              Open
            </span>
            <span>
              <kbd>Esc</kbd>
              Close
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
