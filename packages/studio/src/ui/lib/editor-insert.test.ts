/**
 * Where an added block lands, and that it arrives selected. The schema is the
 * part of Milkdown's that matters here: paragraphs, and the inline `html` atom
 * an unbroken JSX block parses to.
 */
import { Schema, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { EditorState, TextSelection } from "@milkdown/kit/prose/state";
import { describe, expect, it } from "vitest";
import {
  canInsert,
  insertParsed,
  insertTransaction,
  registerInserter,
  subscribeInserter,
} from "./editor-insert";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    text: { group: "inline" },
    html: { group: "inline", inline: true, atom: true, attrs: { value: { default: "" } } },
  },
});

const p = (...children: ProseNode[]) => schema.node("paragraph", null, children);
const text = (value: string) => schema.text(value);
const html = (value: string) => schema.node("html", { value });
const doc = (...blocks: ProseNode[]) => schema.node("doc", null, blocks);

/** What remark would read back: each paragraph's text, a block as its source. */
function outline(node: ProseNode): string[] {
  const lines: string[] = [];
  node.forEach((block) => {
    let line = "";
    block.forEach((child) => {
      line += child.isText ? child.text : `[${String(child.attrs.value)}]`;
    });
    lines.push(line);
  });
  return lines;
}

const CALLOUT = "<Callout>\nText.\n</Callout>";

describe("insertTransaction", () => {
  it("adds at the end, after the last paragraph, and selects the block", () => {
    const state = EditorState.create({ doc: doc(p(text("Intro")), p(text("More"))) });
    const tr = insertTransaction(state, doc(p(html(CALLOUT))), "end");
    expect(outline(tr.doc)).toEqual(["Intro", "More", `[${CALLOUT}]`]);
    expect(tr.selection.toJSON()).toEqual({ type: "node", anchor: 14 });
    expect(tr.doc.nodeAt(14)?.attrs.value).toBe(CALLOUT);
  });

  it("takes the place of an empty last paragraph instead of leaving a blank line", () => {
    const state = EditorState.create({ doc: doc(p(text("Intro")), p()) });
    const tr = insertTransaction(state, doc(p(html(CALLOUT))), "end");
    expect(outline(tr.doc)).toEqual(["Intro", `[${CALLOUT}]`]);
    expect(tr.doc.nodeAt(tr.selection.from)?.attrs.value).toBe(CALLOUT);
  });

  it("adds at the cursor and selects that block, not another one", () => {
    const start = doc(p(html("<Old />")), p(text("Intro")), p(), p(text("End")));
    const state = EditorState.create({
      doc: start,
      // The cursor in the empty third paragraph.
      selection: TextSelection.create(start, 11),
    });
    const tr = insertTransaction(state, doc(p(html(CALLOUT))), "selection");
    expect(outline(tr.doc)).toEqual(["[<Old />]", "Intro", `[${CALLOUT}]`, "End"]);
    expect(tr.doc.nodeAt(tr.selection.from)?.attrs.value).toBe(CALLOUT);
  });

  it("moves the cursor to the end of a plain markdown snippet added at the end", () => {
    const start = doc(p(text("Intro")));
    const state = EditorState.create({
      doc: start,
      // The cursor inside "Intro", where typing must not carry on.
      selection: TextSelection.create(start, 3),
    });
    const tr = insertTransaction(state, doc(p(text("A line"))), "end");
    expect(outline(tr.doc)).toEqual(["Intro", "A line"]);
    // "Intro" fills 0 to 7; "A line" opens at 7 and its text ends at 14.
    expect(tr.selection.toJSON()).toEqual({ type: "text", anchor: 14, head: 14 });
  });
});

describe("insertParsed", () => {
  it("makes no edit when the snippet read as nothing, and leaves the document as it was", () => {
    const start = doc(p(text("Intro")));
    const state = EditorState.create({ doc: start });
    expect(insertParsed(state, null, "end")).toBeNull();
    expect(insertParsed(state, undefined, "selection")).toBeNull();
    expect(insertParsed(state, schema.nodes.doc.create(null, []), "end")).toBeNull();
    expect(state.doc.eq(start)).toBe(true);
  });

  it("adds a snippet that read as content", () => {
    const state = EditorState.create({ doc: doc(p(text("Intro"))) });
    const tr = insertParsed(state, doc(p(html(CALLOUT))), "end");
    expect(tr && outline(tr.doc)).toEqual(["Intro", `[${CALLOUT}]`]);
  });
});

describe("registerInserter", () => {
  it("tells listeners when an editor starts and stops taking inserts", () => {
    const heard: boolean[] = [];
    const stop = subscribeInserter(() => heard.push(canInsert()));
    const unregister = registerInserter(() => true);
    unregister();
    stop();
    registerInserter(() => true)();
    expect(heard).toEqual([true, false]);
  });
});
