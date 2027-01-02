import assert from "node:assert/strict";
import { test } from "node:test";
import { longOpenings, splitEntry, titleAndDetail } from "./changelog/entry.mjs";

test("the opening sentence is the title, and the rest is the detail", () => {
  assert.deepEqual(
    titleAndDetail("`put` returns a\nURL. Send it with the upload.\n\n- One more thing."),
    { title: "`put` returns a URL", detail: "Send it with the upload.\n\n- One more thing." },
  );
});

test("a leading BREAKING marker goes, and a marker inside the text stays", () => {
  assert.deepEqual(titleAndDetail("**BREAKING:** approvals expire after a day. Ask again."), {
    title: "Approvals expire after a day",
    detail: "Ask again.",
  });
  assert.equal(
    titleAndDetail("Add the client.\n\n**BREAKING:** `innerHTML` is refused.").detail,
    "**BREAKING:** `innerHTML` is refused.",
  );
});

test("a line that opens a list is a title without its colon", () => {
  assert.deepEqual(titleAndDetail("Studio fixes from review:\n\n- Discarding works."), {
    title: "Studio fixes from review",
    detail: "- Discarding works.",
  });
});

test("a dot inside a version, a path or a name does not end the opening", () => {
  assert.equal(
    splitEntry("Needs Next.js 15.5.24 and `graft.config.ts` together. More.").title,
    "Needs Next.js 15.5.24 and `graft.config.ts` together",
  );
});

test("a change that is one sentence has no detail", () => {
  assert.deepEqual(titleAndDetail("Render MDX in SvelteKit."), {
    title: "Render MDX in SvelteKit",
    detail: "",
  });
});

test("a written title keeps the whole changeset as the detail", () => {
  const body = "Every actor lists its scopes. No list never means all.";
  assert.deepEqual(
    titleAndDetail(body, { "Every actor lists its scopes.": "Scopes are required" }),
    {
      title: "Scopes are required",
      detail: body,
    },
  );
});

test("a pending changeset that opens too long is named, a short one is not", () => {
  const problems = longOpenings([
    { id: "short", summary: "Studio opens faster. It loads less." },
    { id: "long", summary: `Studio ${"really ".repeat(20)}opens faster.` },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^\.changeset\/long\.md opens with 159 characters: Studio really/);
});
