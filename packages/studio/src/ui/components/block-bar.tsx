/**
 * The bar over a selected component block: its declared settings, built from
 * data. A choice is a dropdown ("Kind Warning"), a size is a pixel box with
 * common sizes, and the block's words open in a small panel under one button.
 *
 * Every change is a whole new block source from `withProp`, handed to the
 * node view, which writes it into the document. So a pick changes one prop
 * and the file keeps every other byte.
 *
 * Lists and panels render in a portal, so the bar, which scrolls inside
 * itself when it runs out of room, never clips them.
 */
import type { EditorSetting } from "@usegraft/contracts";
import { Menu as MenuPrimitive } from "@base-ui-components/react/menu";
import { LucideProvider } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { readBlock, type Block } from "../lib/component-block";
import {
  SET_BY_CODE,
  barLayout,
  choiceShown,
  clampPx,
  propState,
  pxBase,
  pxShown,
  withProp,
  type ChoiceSetting,
  type PxSetting,
  type PxShown,
  type WordSetting,
} from "../lib/block-settings";
import { IconCaretDown, IconMinus, IconPlus } from "./icons";
import { Field, FieldDescription, FieldLabel, Input } from "./ui/field";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "./ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Tooltip } from "./ui/tooltip";

export interface BlockBarProps {
  /** The block's own source: the `html` node's value. */
  source: string;
  /** The block's name as the card shows it, for the bar's accessible name. */
  name: string;
  settings: readonly EditorSetting[];
  /** A new source with one prop changed. */
  onChange: (next: string) => void;
  /** Escape in the bar, with no list open: give the keys back to the editor. */
  onLeave: () => void;
}

/** Under 768px the bar sits at the foot of the screen, so its lists open upward. */
const NARROW = "(max-width: 47.99rem)";

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof matchMedia === "function" && matchMedia(NARROW).matches,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const query = matchMedia(NARROW);
    const onChange = () => setNarrow(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

export function BlockBar({ source, name, settings, onChange, onLeave }: BlockBarProps): ReactNode {
  const block = readBlock(source);
  const narrow = useNarrow();
  if (!block) return null;
  const { controls, words, wordsLabel } = barLayout(settings);
  const set = (prop: string, value: string | null) => {
    const next = withProp(source, prop, value);
    if (next !== null && next !== source) onChange(next);
    return next !== null;
  };
  const side = narrow ? "top" : "bottom";

  const bar = (
    <div
      className={narrow ? "block-bar is-docked" : "block-bar"}
      role="group"
      aria-label={`${name} settings`}
      onKeyDown={(event) => {
        // Lists and panels are portals: React passes their keys up through
        // here, but they handle their own Escape.
        const inBar = event.target instanceof Node && event.currentTarget.contains(event.target);
        if (event.key !== "Escape" || !inBar) return;
        event.preventDefault();
        onLeave();
      }}
    >
      {controls.map((setting) =>
        setting.kind === "choice" ? (
          <ChoiceControl
            key={setting.prop}
            setting={setting}
            block={block}
            side={side}
            onPick={(value) => set(setting.prop, value)}
          />
        ) : (
          <PxControl
            key={setting.prop}
            setting={setting}
            block={block}
            side={side}
            onSet={(value) => set(setting.prop, value)}
          />
        ),
      )}
      {words.length > 0 && (
        <WordsControl
          label={wordsLabel}
          settings={words}
          block={block}
          side={side}
          onSet={(prop, value) => set(prop, value)}
        />
      )}
    </div>
  );
  // Docked at the foot of the screen, the bar leaves the editor's scroller,
  // which may hold it in place of the viewport.
  return narrow ? createPortal(bar, document.body) : bar;
}

/** A control the bar can't use because the source sets it with code. */
function SetByCode({ label }: { label: string }): ReactNode {
  const id = useId();
  return (
    <>
      <Tooltip label={SET_BY_CODE}>
        <button
          type="button"
          className="block-bar-select"
          aria-disabled="true"
          aria-describedby={id}
        >
          <span className="block-bar-key">{label}</span>
          <span className="block-bar-value">Code</span>
        </button>
      </Tooltip>
      <span id={id} className="sr-only">
        {SET_BY_CODE}
      </span>
    </>
  );
}

function ChoiceControl({
  setting,
  block,
  side,
  onPick,
}: {
  setting: ChoiceSetting;
  block: Block;
  side: "top" | "bottom";
  onPick: (value: string) => void;
}): ReactNode {
  const state = propState(block, setting.prop);
  if (!state.settable) return <SetByCode label={setting.label} />;
  const shown = choiceShown(setting, state.value);
  return (
    <Menu modal={false}>
      <MenuTrigger className="block-bar-select">
        <span className="block-bar-key">{setting.label}</span>
        <span className="block-bar-value">{shown.label}</span>
        <IconCaretDown size={14} aria-hidden className="block-bar-caret" />
      </MenuTrigger>
      <MenuContent side={side} className="block-bar-list">
        <MenuPrimitive.Group>
          <MenuPrimitive.GroupLabel className="menu-label">
            {setting.label}
          </MenuPrimitive.GroupLabel>
          <MenuRadioGroup value={shown.listed ? shown.value : null} onValueChange={onPick}>
            {setting.options.map((option) => (
              <MenuRadioItem key={option.value} value={option.value} label={option.label}>
                <span className="menu-item-label block-bar-option">
                  <span>{option.label}</span>
                  {option.help && <span className="block-bar-option-help">{option.help}</span>}
                </span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuPrimitive.Group>
      </MenuContent>
    </Menu>
  );
}

/** What the box holds when nobody is typing in it. */
function pxText(setting: PxSetting, shown: PxShown): string {
  if (shown.kind === "px") return String(shown.px);
  return shown.kind === "full" ? (setting.full?.label ?? "") : shown.text;
}

/**
 * A size in pixels, like the font size box in a spreadsheet: type a number and
 * press Enter, step it with minus and plus or the arrow keys (Shift for ten
 * steps), or pick a common size from the list.
 */
function PxControl({
  setting,
  block,
  side,
  onSet,
}: {
  setting: PxSetting;
  block: Block;
  side: "top" | "bottom";
  onSet: (value: string) => void;
}): ReactNode {
  const [draft, setDraft] = useState<string | null>(null);
  const state = propState(block, setting.prop);
  if (!state.settable) return <SetByCode label={setting.label} />;

  const shown = pxShown(setting, state.value);
  const base = pxBase(setting, shown);
  const lower = setting.label.toLowerCase();
  const text = draft ?? pxText(setting, shown);
  const write = (px: number) => {
    const next = clampPx(setting, px);
    if (shown.kind !== "px" || next !== shown.px) onSet(String(next));
  };
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft !== "") write(Number(draft));
  };
  const step = (by: number) => {
    setDraft(null);
    write((draft ? Number(draft) : base) + by);
  };
  const listValue = shown.kind === "px" ? String(shown.px) : shown.kind === "full" ? "full" : null;

  return (
    <div className="block-bar-px" role="group" aria-label={setting.label}>
      <span className="block-bar-key" aria-hidden>
        {setting.label}
      </span>
      <button
        type="button"
        className="block-bar-step"
        aria-label={`Decrease ${lower}`}
        disabled={shown.kind === "px" && shown.px <= setting.min}
        onClick={() => step(-setting.step)}
      >
        <IconMinus size={14} aria-hidden />
      </button>
      <label className="block-bar-px-field">
        <input
          className="block-bar-px-input"
          aria-label={`${setting.label} in pixels`}
          inputMode="numeric"
          value={text}
          size={Math.max(2, text.length)}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value.replace(/\D/g, "").slice(0, 5))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            } else if (event.key === "Escape" && draft !== null) {
              // Put the box back as it was; a second Escape is the page's.
              event.stopPropagation();
              setDraft(null);
            } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              const by = setting.step * (event.shiftKey ? 10 : 1);
              step(event.key === "ArrowUp" ? by : -by);
            }
          }}
        />
        {shown.kind === "px" || draft !== null ? (
          <span className="block-bar-unit" aria-hidden>
            px
          </span>
        ) : null}
      </label>
      <button
        type="button"
        className="block-bar-step"
        aria-label={`Increase ${lower}`}
        disabled={shown.kind === "px" && shown.px >= setting.max}
        onClick={() => step(setting.step)}
      >
        <IconPlus size={14} aria-hidden />
      </button>
      {(setting.presets.length > 0 || setting.full) && (
        <Menu modal={false}>
          <MenuTrigger className="block-bar-step" aria-label={`${setting.label}: common sizes`}>
            <IconCaretDown size={14} aria-hidden />
          </MenuTrigger>
          <MenuContent side={side} className="block-bar-list block-bar-sizes">
            <MenuPrimitive.Group>
              <MenuPrimitive.GroupLabel className="menu-label">
                {setting.label}
              </MenuPrimitive.GroupLabel>
              <MenuRadioGroup
                value={listValue}
                onValueChange={(value: string) => {
                  setDraft(null);
                  if (value === "full" && setting.full) onSet(setting.full.value);
                  else write(Number(value));
                }}
              >
                {setting.presets.map((px) => (
                  <MenuRadioItem key={px} value={String(px)}>
                    <span className="menu-item-label block-bar-number">{px}</span>
                  </MenuRadioItem>
                ))}
                {setting.full && (
                  <MenuRadioItem value="full">
                    <span className="menu-item-label">{setting.full.label}</span>
                  </MenuRadioItem>
                )}
              </MenuRadioGroup>
            </MenuPrimitive.Group>
          </MenuContent>
        </Menu>
      )}
    </div>
  );
}

/** The block's words and links, in a narrow panel under one button. Changes apply as you type. */
function WordsControl({
  label,
  settings,
  block,
  side,
  onSet,
}: {
  label: string;
  settings: WordSetting[];
  block: Block;
  side: "top" | "bottom";
  onSet: (prop: string, value: string | null) => boolean;
}): ReactNode {
  return (
    <Popover>
      <PopoverTrigger className="block-bar-select">
        <span className="block-bar-value">{label}</span>
        <IconCaretDown size={14} aria-hidden className="block-bar-caret" />
      </PopoverTrigger>
      <PopoverContent side={side} className="block-bar-words" aria-label={label}>
        {settings.map((setting) => (
          <WordField
            key={setting.prop}
            setting={setting}
            block={block}
            onSet={(value) => onSet(setting.prop, value)}
          />
        ))}
      </PopoverContent>
    </Popover>
  );
}

function WordField({
  setting,
  block,
  onSet,
}: {
  setting: WordSetting;
  block: Block;
  onSet: (value: string | null) => boolean;
}): ReactNode {
  // What the editor typed when the source can't hold it, so the field keeps
  // their text and says why instead of snapping back.
  const [refused, setRefused] = useState<string | null>(null);
  const state = propState(block, setting.prop);
  const help = !state.settable
    ? SET_BY_CODE
    : refused !== null
      ? "Use either ' or \", not both."
      : setting.help;
  return (
    <Field className="block-bar-field" invalid={refused !== null}>
      <FieldLabel>{setting.label}</FieldLabel>
      <Input
        value={state.settable ? (refused ?? state.value ?? "") : ""}
        placeholder={setting.placeholder}
        disabled={!state.settable}
        inputMode={setting.kind === "link" ? "url" : undefined}
        spellCheck={setting.kind === "text"}
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
          const value = event.target.value;
          // An empty field removes the prop, so the component falls back to
          // its own default instead of rendering an empty string.
          setRefused(onSet(value === "" ? null : value) ? null : value);
        }}
      />
      {help && <FieldDescription>{help}</FieldDescription>}
    </Field>
  );
}

/**
 * Mount a bar into a host element a node view owns. The node view calls
 * `render` with each new source and `unmount` when the block is deselected or
 * the view goes away.
 */
export interface MountedBlockBar {
  render: (props: BlockBarProps) => void;
  unmount: () => void;
}

export function mountBlockBar(host: HTMLElement): MountedBlockBar {
  const root = createRoot(host);
  return {
    // Its own React root, outside the app's provider, so it sets the icon
    // size and stroke the app sets once.
    render: (props) =>
      root.render(
        <LucideProvider size={16} strokeWidth={1.75}>
          <BlockBar {...props} />
        </LucideProvider>,
      ),
    unmount: () => root.unmount(),
  };
}
