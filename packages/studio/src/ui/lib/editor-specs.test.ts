import { describe, expect, it } from "vitest";
import { withListDefaults } from "./editor-specs";

describe("withListDefaults", () => {
  it("reads a declaration from an older reply, with no list fields, as empty lists", () => {
    const [spec] = withListDefaults([{ component: "Callout", snippet: "<Callout />" }]);
    expect(spec).toMatchObject({
      component: "Callout",
      snippet: "<Callout />",
      hideProps: [],
      children: [],
      settings: [],
      howTo: [],
    });
  });

  it("keeps the lists a declaration has", () => {
    const [spec] = withListDefaults([{ component: "Faq", howTo: ["Add a question."] }]);
    expect(spec?.howTo).toEqual(["Add a question."]);
  });

  it("drops entries without a component name and reads a missing list as none", () => {
    expect(withListDefaults(undefined)).toEqual([]);
    // SAFETY: a malformed entry on purpose, the case the reader must survive.
    const malformed = {} as never;
    expect(withListDefaults([malformed, { component: "Hero" }])).toHaveLength(1);
  });
});
