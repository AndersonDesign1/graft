/**
 * What one changeset becomes on the changelog page: a short title a reader can
 * scan, and the detail behind it.
 *
 * The title is the changeset's opening sentence. That makes the page's shape a
 * property of how changesets are written, so a new release needs no editing:
 * `gen-changelog.mjs --check` refuses a pending changeset whose opening is too
 * long to scan. Changesets released before that rule keep their own words as
 * the detail, and get a title from `titles.json`.
 */

/** The longest opening that still reads as one or two short lines in a list. */
export const MAX_TITLE = 100;

/** `**BREAKING:**` at the start. The page lists these under that heading. */
const MARKER = /^\*\*BREAKING:\*\*\s*/i;

const upperFirst = (text) => text.replace(/^[a-z]/, (letter) => letter.toUpperCase());

/** Match `words` at the start of hard-wrapped text, whatever the line breaks. */
function lengthOf(words, text) {
  let at = 0;
  for (const word of words.split(" ")) {
    while (/\s/.test(text[at] ?? "")) at++;
    at += word.length;
  }
  return at;
}

/**
 * Split a changeset into its opening sentence, the title that makes, all of
 * its text, and the text after the opening. The opening ends at the first
 * sentence end, or with the first paragraph when that has none (a line such as
 * "Studio fixes from review:" before a list).
 */
export function splitEntry(body) {
  const text = body.trim().replace(MARKER, "");
  const paragraph = text
    .split(/\n[ \t]*\n/, 1)[0]
    .replace(/\s+/g, " ")
    .trim();
  const opening = /^.+?[.!?](?=\s|$)/.exec(paragraph)?.[0] ?? paragraph;
  return {
    opening,
    title: upperFirst(opening.replace(/[.:]$/, "")),
    text: upperFirst(text),
    rest: upperFirst(text.slice(lengthOf(opening, text)).trim()),
  };
}

/**
 * The title and detail to print. With a written title the detail is the whole
 * changeset, so nothing it said is lost. Without one the opening is the title,
 * and the detail is what follows it.
 */
export function titleAndDetail(body, writtenTitles = {}) {
  const { opening, title, text, rest } = splitEntry(body);
  const written = writtenTitles[opening];
  return written === undefined ? { title, detail: rest } : { title: written, detail: text };
}

/**
 * Problems with pending changesets, as messages a person can act on. Each item
 * is `{ id, summary }`.
 */
export function longOpenings(changesets) {
  return changesets.flatMap(({ id, summary }) => {
    const { title } = splitEntry(summary);
    return title.length <= MAX_TITLE
      ? []
      : [`.changeset/${id}.md opens with ${title.length} characters: ${title}`];
  });
}
