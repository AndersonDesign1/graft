import { describe, expect, it } from "vitest";
import { EditorSetting } from "./introspection";

const px = { kind: "px", prop: "width", label: "Width", min: 16, max: 96, default: 32 };
const choice = {
  kind: "choice",
  prop: "type",
  label: "Kind",
  options: [
    { value: "note", label: "Note" },
    { value: "warning", label: "Warning" },
  ],
};

/** The paths of every problem a declaration has, or [] when it parses. */
function problems(setting: unknown): string[] {
  const result = EditorSetting.safeParse(setting);
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("EditorSetting px", () => {
  it("takes a size whose default and presets sit inside its range", () => {
    expect(EditorSetting.parse({ ...px, presets: [16, 48, 96] })).toEqual({
      ...px,
      step: 1,
      presets: [16, 48, 96],
    });
  });

  it("refuses a min larger than its max", () => {
    expect(problems({ ...px, min: 96, max: 16, default: 32 })).toEqual(["min"]);
  });

  it("refuses a default outside the range", () => {
    expect(problems({ ...px, default: 8 })).toEqual(["default"]);
    expect(problems({ ...px, default: 120 })).toEqual(["default"]);
  });

  it("refuses each preset outside the range", () => {
    expect(problems({ ...px, presets: [8, 32, 200] })).toEqual(["presets.0", "presets.2"]);
  });

  it("refuses a full-width value that reads as a size", () => {
    expect(problems({ ...px, full: { value: "960px", label: "Full" } })).toEqual(["full.value"]);
    expect(problems({ ...px, full: { value: "full", label: "Full width" } })).toEqual([]);
  });
});

describe("EditorSetting choice", () => {
  it("refuses a default that is not one of the options", () => {
    expect(problems({ ...choice, default: "warning" })).toEqual([]);
    expect(problems({ ...choice, default: "danger" })).toEqual(["default"]);
  });

  it("refuses two options with the same value", () => {
    const options = [...choice.options, { value: "note", label: "Aside" }];
    expect(problems({ ...choice, options })).toEqual(["options.2.value"]);
  });
});
