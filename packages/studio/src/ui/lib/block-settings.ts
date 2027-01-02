/**
 * What a block's bar shows for each declared setting, and how a change is
 * written back.
 *
 * The bar reads a block's props from its source and writes every change with
 * `writeBlock`, so a pick in a dropdown changes one prop's value and no other
 * byte of the file. A prop the source writes as code (`size={big}`) or as a
 * bare flag can't be set this way: the bar says so and leaves it to the
 * block's source.
 */
import type { EditorSetting } from "@usegraft/core/contracts";
import { writeBlock, type Block } from "./component-block";

export type ChoiceSetting = Extract<EditorSetting, { kind: "choice" }>;
export type PxSetting = Extract<EditorSetting, { kind: "px" }>;
export type WordSetting = Extract<EditorSetting, { kind: "text" | "link" }>;

/** Why a control is off, shown on hover and focus and read as its description. */
export const SET_BY_CODE = "Set by code in the source. Use Edit source to change it.";

/** A prop's current value, or why the bar can't change it. */
export type PropState = { settable: true; value: string | undefined } | { settable: false };

export function propState(block: Block, prop: string): PropState {
  const found = block.props.find((p) => p.name === prop);
  if (!found) return { settable: true, value: undefined };
  if (found.kind !== "string") return { settable: false };
  return { settable: true, value: found.value };
}

/** The bar's two rows of work: controls that sit in it, and words that open under it. */
export interface BarLayout {
  controls: (ChoiceSetting | PxSetting)[];
  words: WordSetting[];
  /** The words button's label: the one setting's own, or "Details" for several. */
  wordsLabel: string;
}

export function barLayout(settings: readonly EditorSetting[]): BarLayout {
  const controls: BarLayout["controls"] = [];
  const words: WordSetting[] = [];
  for (const setting of settings) {
    if (setting.kind === "choice" || setting.kind === "px") controls.push(setting);
    else words.push(setting);
  }
  return { controls, words, wordsLabel: words.length === 1 ? words[0]!.label : "Details" };
}

/**
 * The option a choice shows. A missing prop shows the default; a value the
 * declaration doesn't list shows as itself, with no option checked, rather
 * than as an option the file doesn't hold.
 */
export function choiceShown(
  setting: ChoiceSetting,
  value: string | undefined,
): { value: string; label: string; listed: boolean } {
  const current = value ?? setting.default ?? setting.options[0]!.value;
  const option = setting.options.find((o) => o.value === current);
  return option
    ? { value: option.value, label: option.label, listed: true }
    : { value: current, label: current, listed: false };
}

/** A size as the box shows it: pixels, the full-width choice, or text it can't read. */
export type PxShown =
  | { kind: "px"; px: number }
  | { kind: "full" }
  | { kind: "other"; text: string };

export function pxShown(setting: PxSetting, value: string | undefined): PxShown {
  if (value === undefined) return { kind: "px", px: setting.default };
  if (setting.full && value === setting.full.value) return { kind: "full" };
  const match = /^\s*(\d+)\s*(px)?\s*$/.exec(value);
  return match ? { kind: "px", px: Number(match[1]) } : { kind: "other", text: value };
}

export function clampPx(setting: PxSetting, px: number): number {
  return Math.min(setting.max, Math.max(setting.min, Math.round(px)));
}

/** The pixels a step starts from: full width counts as the largest size. */
export function pxBase(setting: PxSetting, shown: PxShown): number {
  if (shown.kind === "px") return shown.px;
  return shown.kind === "full" ? setting.max : setting.default;
}

/**
 * The block's source with one prop set, or removed with `null`. Null back
 * means the source can't take this value safely (a value holding both quote
 * marks, a prop that turned into code); the caller keeps the old source.
 */
export function withProp(source: string, prop: string, value: string | null): string | null {
  return writeBlock(source, { props: { [prop]: value } });
}
