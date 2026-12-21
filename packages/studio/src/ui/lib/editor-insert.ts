/**
 * Insert a block into whichever rich editor is currently mounted.
 *
 * The ⌘K palette lives at the top of the app and the editor is several levels
 * below it, so this is a one-slot registry rather than a prop: exactly one
 * document is open at a time, its editor registers on mount and clears on
 * unmount, and the palette asks whether there is anything to insert into.
 *
 * Insertion goes through Crepe's `/` block menu for markdown structure —
 * headings, lists, tables — which is Milkdown's own feature and works well.
 * What it cannot know about is *this project's* components, which is the gap
 * this fills: the Add a block picker offers the components the project
 * declared, and the snippet each declaration carries is inserted verbatim.
 */
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { EditorState, Selection, Transaction } from "@milkdown/kit/prose/state";

/**
 * Where a block goes: at the cursor (the palette, opened from inside the text)
 * or at the end of the document (the Add a block button under it).
 */
export type InsertAt = "selection" | "end";

/** Returns false when the editor could not read the snippet, so nothing went in. */
export type InsertFn = (mdx: string, at: InsertAt) => boolean;

let active: InsertFn | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Called by the editor on mount. Returns the teardown. */
export function registerInserter(fn: InsertFn): () => void {
  active = fn;
  notify();
  return () => {
    // Only clear if we are still the current one: a remount for a new document
    // registers the replacement before the old instance tears down.
    if (active === fn) {
      active = null;
      notify();
    }
  };
}

/** Hear when an editor starts or stops taking inserts, for `useSyncExternalStore`. */
export function subscribeInserter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function canInsert(): boolean {
  return active !== null;
}

/** True when the open editor took the snippet; false with no editor, or when it could not read it. */
export function insertBlock(mdx: string, at: InsertAt = "selection"): boolean {
  if (!active) return false;
  return active(mdx, at);
}

/**
 * The edit for a snippet as the editor's parser returned it, or null when it
 * read as nothing: the parser gives back no document, or one with no content,
 * for markdown it cannot make sense of. Null means the document stays as it
 * was and the caller reports that nothing went in.
 */
export function insertParsed(
  state: EditorState,
  parsed: ProseNode | null | undefined,
  at: InsertAt,
): Transaction | null {
  if (!parsed || parsed.content.size === 0) return null;
  return insertTransaction(state, parsed, at);
}

/**
 * The edit that puts a parsed snippet in the document, with the block it
 * added selected so the person sees what arrived.
 *
 * Types only from @milkdown/kit: this module loads with the app shell, and the
 * editor's packages load with the editor (see rich-editor.tsx on why a value
 * import from the kit is unsafe as well).
 */
export function insertTransaction(
  state: EditorState,
  parsed: ProseNode,
  at: InsertAt,
): Transaction {
  let tr = state.tr;
  let from: number;
  let to: number;
  if (at === "end") {
    // After the last block. An empty paragraph at the end is the place a
    // person would have typed into, so the block takes it rather than leaving
    // it behind, where remark would write it out as a stray `<br />`.
    const end = state.doc.content.size;
    const last = state.doc.lastChild;
    from =
      last && last.type.name === "paragraph" && last.content.size === 0 ? end - last.nodeSize : end;
    tr = tr.replaceWith(from, end, parsed.content);
    to = from + parsed.content.size;
  } else {
    // `replaceSelection` with the parsed document's own slice, rather than
    // `replaceWith` over the selection's range. replaceWith inserts *beside*
    // the cursor's block and leaves the block it was in behind, so inserting
    // into an empty paragraph stranded that paragraph, which remark writes out
    // as `<br />`. replaceSelection uses the slice's open depths to fit the
    // content into the block structure, which is what "put this here" means.
    // `node.slice(0)` rather than constructing a Slice keeps this free of a
    // value import.
    from = state.selection.from;
    tr = tr.replaceSelection(parsed.slice(0));
    from = tr.mapping.map(from, -1);
    // replaceSelection leaves the cursor at the end of what it put in.
    to = tr.selection.to;
  }
  return selectInserted(tr, from, to);
}

/**
 * Select the component block (Milkdown's `html` atom) the transaction added
 * between `from` and `to`. A snippet that is plain markdown gets the cursor at
 * its end, so typing carries on after what arrived: `replaceWith` would
 * otherwise leave the cursor wherever it was in the old text.
 */
function selectInserted(tr: Transaction, from: number, to: number): Transaction {
  let block: number | undefined;
  tr.doc.nodesBetween(from, to, (node, pos) => {
    if (block !== undefined) return false;
    if (node.type.name === "html" && pos >= from) block = pos;
    return true;
  });
  const kind = selectionClass(tr.selection);
  if (block === undefined) return tr.setSelection(kind.near(tr.doc.resolve(to), -1));
  return tr.setSelection(kind.fromJSON(tr.doc, { type: "node", anchor: block }));
}

/**
 * ProseMirror's own Selection class, reached from a selection already in the
 * state rather than imported, so it is always the copy the editor runs. Its
 * static `fromJSON` builds any registered kind, a NodeSelection included;
 * TextSelection and NodeSelection override it with their own, so walk up to
 * the base class.
 */
function selectionClass(selection: Selection): typeof Selection {
  let kind: unknown = selection.constructor;
  while (Object.getPrototypeOf(kind) !== Function.prototype) kind = Object.getPrototypeOf(kind);
  // SAFETY: the loop stops at the root of the selection's class chain, which
  // in ProseMirror is Selection itself.
  return kind as typeof Selection;
}
