/**
 * How the bar reads a prop it was not written for: a value the declaration
 * doesn't list, a size with a unit, a size it can't read. Showing any of
 * these as a listed option would say the file holds something it doesn't.
 */
import type { EditorSetting } from "@usegraft/core/contracts";
import { describe, expect, it } from "vitest";
import {
  barLayout,
  choiceShown,
  pxShown,
  type ChoiceSetting,
  type PxSetting,
} from "./block-settings";

const kind: ChoiceSetting = {
  kind: "choice",
  prop: "type",
  label: "Kind",
  options: [
    { value: "info", label: "Note" },
    { value: "warning", label: "Warning" },
  ],
};

const size: PxSetting = {
  kind: "px",
  prop: "size",
  label: "Size",
  min: 8,
  max: 96,
  step: 1,
  presets: [],
  default: 32,
  full: { value: "full", label: "Full width" },
};

describe("choiceShown", () => {
  it("shows the first option for a missing prop when nothing is declared default", () => {
    expect(choiceShown(kind, undefined)).toEqual({ value: "info", label: "Note", listed: true });
  });

  it("shows a value the declaration doesn't list as itself, unchecked", () => {
    expect(choiceShown(kind, "danger")).toEqual({
      value: "danger",
      label: "danger",
      listed: false,
    });
  });
});

describe("pxShown", () => {
  it("reads pixels with or without the unit, and the full-width value", () => {
    expect(pxShown(size, "52")).toEqual({ kind: "px", px: 52 });
    expect(pxShown(size, "52px")).toEqual({ kind: "px", px: 52 });
    expect(pxShown(size, "full")).toEqual({ kind: "full" });
    expect(pxShown(size, undefined)).toEqual({ kind: "px", px: 32 });
  });

  it("keeps a size it can't read as text instead of guessing a number", () => {
    expect(pxShown(size, "large")).toEqual({ kind: "other", text: "large" });
    expect(pxShown(size, "2em")).toEqual({ kind: "other", text: "2em" });
  });
});

describe("barLayout", () => {
  const words = (prop: string, label: string): EditorSetting => ({ kind: "text", prop, label });

  it("names the words button after its one setting, or Details for several", () => {
    expect(barLayout([kind, words("title", "Title")]).wordsLabel).toBe("Title");
    expect(barLayout([words("title", "Title"), words("href", "Link")]).wordsLabel).toBe("Details");
  });

  it("keeps choices and sizes in the bar in their declared order", () => {
    expect(barLayout([size, words("title", "Title"), kind]).controls.map((s) => s.prop)).toEqual([
      "size",
      "type",
    ]);
  });
});
