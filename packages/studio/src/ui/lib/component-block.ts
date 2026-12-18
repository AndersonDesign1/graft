/**
 * Edit an MDX component block without rewriting it.
 *
 * Studio shows a project component (a Callout, a Steps list) as a block an
 * editor can change: its text in place, its props in a short form. What gets
 * saved has to stay the author's file. A serialiser that rebuilt the tag from
 * a parsed shape would reorder props, swap quote marks and reflow the body,
 * and the Git diff for "changed a word" would touch every line.
 *
 * So nothing here rebuilds anything. A block is its source string, and every
 * edit is a splice: a prop's value is replaced inside its own quotes, a new
 * prop is added just before the tag's `>`, the body is replaced between the
 * tags with the same blank lines around it. Bytes nobody touched are the
 * bytes that were loaded, and an edit that is undone gives back the original
 * file exactly.
 *
 * Anything this cannot read returns null, and the caller keeps showing the
 * block as code. Refusing is always safe.
 */

/** One run of a document: plain markdown, or one top-level component block. */
export interface Segment {
  kind: "markdown" | "component";
  /** The exact bytes, line endings included. Joining every segment gives the file back. */
  source: string;
  /** The component's name, for a component segment. */
  name?: string;
}

export interface BlockProp {
  name: string;
  /** A quoted value, unquoted; the raw text of a `{…}` expression; "" for a bare flag. */
  value: string;
  kind: "string" | "expression" | "flag";
  /** Where the prop starts, including the whitespace before it. */
  start: number;
  end: number;
  /** Where the value sits inside its quotes or braces, for a splice. */
  valueStart: number;
  valueEnd: number;
  quote?: '"' | "'";
}

export interface Block {
  name: string;
  props: BlockProp[];
  selfClosing: boolean;
  /** Just past the component's name in the opening tag. */
  nameEnd: number;
  /** Index of the `>` (or the `/` of `/>`) that ends the opening tag. */
  openEnd: number;
  /** The body sits between these two offsets; empty for a self-closing block. */
  bodyStart: number;
  bodyEnd: number;
  /** The body without the blank lines around it, as an editor sees it. */
  body: string;
  source: string;
}

export interface BlockEdit {
  /** New prop values. `null` removes the prop. A value equal to the current one changes nothing. */
  props?: Record<string, string | null>;
  /** New body text, without the blank lines around it. */
  body?: string;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const OPEN_TAG = /^<([A-Z][\w.]*)(?=[\s>/]|$)/;
const NAME_START = /[A-Za-z_$]/;
const NAME_CHAR = /[\w.$:-]/;

/** A component name as a pattern that matches only that name. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A closing tag for `name`, with the whitespace MDX allows before its `>`. */
function closeTag(name: string): RegExp {
  return new RegExp(`</${escapeRegExp(name)}\\s*>`, "g");
}

function lines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/**
 * Read an opening tag that starts at `from`. Returns where it ends and its
 * props, or null if it is not a tag this module understands.
 */
function readOpenTag(
  source: string,
  from: number,
): {
  name: string;
  props: BlockProp[];
  nameEnd: number;
  end: number;
  selfClosing: boolean;
} | null {
  const head = OPEN_TAG.exec(source.slice(from));
  if (!head) return null;
  const name = head[1]!;
  const nameEnd = from + head[0].length;
  let i = nameEnd;
  const props: BlockProp[] = [];
  for (;;) {
    const start = i;
    while (i < source.length && /\s/.test(source[i]!)) i++;
    const ch = source[i];
    if (ch === undefined) return null;
    if (ch === ">") return { name, props, nameEnd, end: i, selfClosing: false };
    if (ch === "/" && source[i + 1] === ">") {
      return { name, props, nameEnd, end: i, selfClosing: true };
    }
    if (!NAME_START.test(ch) || i === start) return null;
    const nameStart = i;
    while (i < source.length && NAME_CHAR.test(source[i]!)) i++;
    const propName = source.slice(nameStart, i);
    const nameStop = i;
    // MDX allows spaces around `=`, as in `type = "warning"`.
    let j = i;
    while (j < source.length && /\s/.test(source[j]!)) j++;
    if (source[j] !== "=") {
      props.push({
        name: propName,
        value: "",
        kind: "flag",
        start,
        end: nameStop,
        valueStart: nameStop,
        valueEnd: nameStop,
      });
      continue;
    }
    i = j + 1;
    while (i < source.length && /\s/.test(source[i]!)) i++;
    const open = source[i];
    if (open === '"' || open === "'") {
      const close = source.indexOf(open, i + 1);
      if (close === -1) return null;
      props.push({
        name: propName,
        value: source.slice(i + 1, close),
        kind: "string",
        start,
        end: close + 1,
        valueStart: i + 1,
        valueEnd: close,
        quote: open,
      });
      i = close + 1;
    } else if (open === "{") {
      // Balanced braces, skipping over strings inside the expression.
      let depth = 0;
      let j = i;
      for (; j < source.length; j++) {
        const c = source[j]!;
        if (c === '"' || c === "'" || c === "`") {
          // Step over the string, skipping escaped characters as the card's
          // own parser does, so `"a\" }"` does not end the expression early.
          let end = j + 1;
          while (end < source.length && source[end] !== c) end += source[end] === "\\" ? 2 : 1;
          if (end >= source.length) return null;
          j = end;
        } else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) break;
      }
      if (j >= source.length) return null;
      props.push({
        name: propName,
        value: source.slice(i + 1, j),
        kind: "expression",
        start,
        end: j + 1,
        valueStart: i + 1,
        valueEnd: j,
      });
      i = j + 1;
    } else {
      return null;
    }
  }
}

/** Does this line open a block at column 0, outside code? */
function blockName(line: string): string | null {
  return OPEN_TAG.exec(line)?.[1] ?? null;
}

/**
 * Cut a document body into markdown runs and top-level component blocks.
 * Joining the `source` of every segment always gives back the input.
 */
export function splitSegments(body: string): Segment[] {
  const out: Segment[] = [];
  const all = lines(body);
  let markdown = "";
  let fence: string | null = null;
  let offset = 0;
  const flush = () => {
    if (markdown) out.push({ kind: "markdown", source: markdown });
    markdown = "";
  };

  for (let n = 0; n < all.length; n++) {
    const line = all[n]!;
    const fenceMark = FENCE.exec(line)?.[1];
    if (fence) {
      if (fenceMark && fenceMark[0] === fence[0] && fenceMark.length >= fence.length) fence = null;
      markdown += line;
      offset += line.length;
      continue;
    }
    if (fenceMark) {
      fence = fenceMark;
      markdown += line;
      offset += line.length;
      continue;
    }
    const name = blockName(line);
    const end = name ? blockEnd(body, offset, name) : -1;
    if (name && end !== -1) {
      flush();
      const source = body.slice(offset, end);
      out.push({ kind: "component", source, name });
      // Skip the lines the block covered.
      let covered = line.length;
      while (offset + covered < end) covered += all[++n]!.length;
      offset += covered;
      continue;
    }
    markdown += line;
    offset += line.length;
  }
  flush();
  return out;
}

/**
 * Where a block that opens at `from` ends: just past the line holding its
 * closing tag. Nested blocks of the same name are counted; fenced code is
 * skipped. -1 if it never closes.
 */
function blockEnd(body: string, from: number, name: string): number {
  const tag = readOpenTag(body, from);
  if (!tag) return -1;
  const lineEnd = (at: number) => {
    const nl = body.indexOf("\n", at);
    return nl === -1 ? body.length : nl + 1;
  };
  if (tag.selfClosing) return lineEnd(tag.end);
  let depth = 1;
  let fence: string | null = null;
  let at = tag.end + 1;
  // The rest of the opening line, then whole lines.
  let first = true;
  while (at < body.length) {
    const end = lineEnd(at);
    const line = body.slice(at, end);
    const fenceMark = first ? undefined : FENCE.exec(line)?.[1];
    if (fence) {
      if (fenceMark && fenceMark[0] === fence[0] && fenceMark.length >= fence.length) fence = null;
    } else if (fenceMark) {
      fence = fenceMark;
    } else {
      const opens = new RegExp(`<${escapeRegExp(name)}(?=[\\s>])`, "g");
      let m: RegExpExecArray | null;
      const events: { at: number; d: number }[] = [];
      while ((m = opens.exec(line))) {
        const t = readOpenTag(body, at + m.index);
        if (t && !t.selfClosing) events.push({ at: m.index, d: 1 });
      }
      const closes = closeTag(name);
      while ((m = closes.exec(line))) events.push({ at: m.index, d: -1 });
      events.sort((a, b) => a.at - b.at);
      for (const e of events) {
        depth += e.d;
        if (depth === 0) return end;
      }
    }
    first = false;
    at = end;
  }
  return -1;
}

/** Read one component block, or null if it is not one this module can edit. */
export function readBlock(source: string): Block | null {
  // A block can keep the indent or blank lines it had before its tag.
  const lead = /^\s*/.exec(source)![0].length;
  const tag = readOpenTag(source, lead);
  if (!tag) return null;
  if (tag.selfClosing) {
    const rest = source.slice(tag.end + 2);
    if (rest.trim() !== "") return null;
    return {
      name: tag.name,
      props: tag.props,
      selfClosing: true,
      nameEnd: tag.nameEnd,
      openEnd: tag.end,
      bodyStart: tag.end + 2,
      bodyEnd: tag.end + 2,
      body: "",
      source,
    };
  }
  let closeAt = -1;
  let closeEnd = -1;
  for (const m of source.matchAll(closeTag(tag.name))) {
    closeAt = m.index;
    closeEnd = m.index + m[0].length;
  }
  if (closeAt === -1 || closeAt < tag.end) return null;
  if (source.slice(closeEnd).trim() !== "") return null;
  const bodyStart = tag.end + 1;
  const raw = source.slice(bodyStart, closeAt);
  return {
    name: tag.name,
    props: tag.props,
    selfClosing: false,
    nameEnd: tag.nameEnd,
    openEnd: tag.end,
    bodyStart,
    bodyEnd: closeAt,
    body: raw.replace(/^\s*\n/, "").replace(/\n\s*$/, ""),
    source,
  };
}

/** A prop's string value, or undefined when it is missing or not a plain string. */
export function propValue(block: Block, name: string): string | undefined {
  const prop = block.props.find((p) => p.name === name);
  return prop?.kind === "string" ? prop.value : undefined;
}

/**
 * Apply an edit to a block's source. Every change is a splice; what the edit
 * does not name keeps its bytes. Returns null when an edit cannot be made
 * safely (a prop that is an expression, a value holding both quote marks).
 */
export function writeBlock(source: string, edit: BlockEdit): string | null {
  const block = readBlock(source);
  if (!block) return null;
  const splices: { start: number; end: number; text: string }[] = [];

  if (edit.body !== undefined && !block.selfClosing && edit.body !== block.body) {
    const raw = source.slice(block.bodyStart, block.bodyEnd);
    const lead = /^\s*\n/.exec(raw)?.[0] ?? "";
    const trail = /\n\s*$/.exec(raw.slice(lead.length))?.[0] ?? "";
    splices.push({ start: block.bodyStart, end: block.bodyEnd, text: lead + edit.body + trail });
  }

  let insertText = "";
  for (const [name, next] of Object.entries(edit.props ?? {})) {
    const prop = block.props.find((p) => p.name === name);
    if (next === null) {
      if (prop) splices.push({ start: prop.start, end: prop.end, text: "" });
      continue;
    }
    if (prop) {
      if (prop.kind === "string" && prop.value === next) continue;
      if (prop.kind !== "string") return null;
      const quote = next.includes(prop.quote!) ? (prop.quote === '"' ? "'" : '"') : prop.quote!;
      if (next.includes(quote)) return null;
      if (quote === prop.quote) {
        splices.push({ start: prop.valueStart, end: prop.valueEnd, text: next });
      } else {
        splices.push({
          start: prop.valueStart - 1,
          end: prop.valueEnd + 1,
          text: quote + next + quote,
        });
      }
      continue;
    }
    if (next.includes('"') && next.includes("'")) return null;
    const quote = next.includes('"') ? "'" : '"';
    insertText += ` ${name}=${quote}${next}${quote}`;
  }
  if (insertText) {
    // After the last prop, or straight after the name: never inside the
    // whitespace before `>`, so a tag split over lines keeps its shape.
    const where = block.props.at(-1)?.end ?? block.nameEnd;
    splices.push({ start: where, end: where, text: insertText });
  }

  splices.sort((a, b) => b.start - a.start);
  let out = source;
  for (const s of splices) out = out.slice(0, s.start) + s.text + out.slice(s.end);
  return out;
}

/** The child blocks of a container (each Step in Steps, each Tab in Tabs), as segments. */
export function childSegments(block: Block): Segment[] {
  return splitSegments(block.source.slice(block.bodyStart, block.bodyEnd));
}

/** Replace a container's body with new child segments, keeping every other byte. */
export function withChildren(block: Block, children: Segment[]): string {
  return (
    block.source.slice(0, block.bodyStart) +
    children.map((c) => c.source).join("") +
    block.source.slice(block.bodyEnd)
  );
}
