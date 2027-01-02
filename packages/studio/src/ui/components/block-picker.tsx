/**
 * Add a block: the project's components, each with an example and how to use
 * it, before anything lands in the document.
 *
 * The palette's old insert group put a snippet in the page from its name
 * alone, which works for whoever wrote the component and nobody else. Here the
 * example is the same card the canvas draws, built from the snippet that will
 * be inserted, so what you see is what you get. The words under it come from
 * the component's declaration (`about`, `useFor`, `howTo`); a declaration
 * without them still lists its block, with only the example.
 *
 * On a laptop the list and the detail sit side by side. Under 48rem they are
 * two steps: the list, then the detail with a back button.
 */
import type { EditorComponentSpec } from "@usegraft/core/contracts";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { toast } from "sonner";
import { canInsert, insertBlock } from "../lib/editor-insert";
import type { BlockPickerRequest } from "../lib/studio";
import { IconBack, IconComponentBlock, IconPlus } from "./icons";
import { renderComponentPreview } from "./mdx-card";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

const PHONE = "(max-width: 48rem)";

const nameOf = (spec: EditorComponentSpec): string => spec.label ?? spec.component;

/**
 * The declared components an editor can add. A declaration without a snippet
 * still renders as a card in the canvas; it just has nothing to insert.
 */
export function addableBlocks(
  components: readonly EditorComponentSpec[],
): readonly EditorComponentSpec[] {
  // One entry per component. Two declaration files naming the same component
  // resolve the way the canvas resolves them: the later file wins.
  const byName = new Map(components.map((spec) => [spec.component, spec]));
  return [...byName.values()].filter((spec) => spec.snippet);
}

export function BlockPicker({
  request,
  components,
  onClose,
}: {
  /** Null while closed. A new object on every open, which resets the picker. */
  request: BlockPickerRequest | null;
  /** The project's component declarations. */
  components: readonly EditorComponentSpec[];
  onClose: () => void;
}) {
  const blocks = useMemo(() => addableBlocks(components), [components]);
  // The last request, kept through the close animation so the dialog does not
  // blank out while it fades. A new request resets the picker in the same
  // render, so it never opens on the last session's block for a frame.
  const [shown, setShown] = useState<BlockPickerRequest | null>(null);
  const [current, setCurrent] = useState<string | undefined>(undefined);
  const [step, setStep] = useState<"list" | "detail">("list");
  if (request !== null && request !== shown) {
    setShown(request);
    const named = blocks.find((spec) => spec.component === request.component);
    setCurrent((named ?? blocks[0])?.component);
    // Opened on one block (from the palette): on a phone, go straight to it.
    setStep(named && window.matchMedia?.(PHONE).matches ? "detail" : "list");
  }
  // Set when a block was added, so a second press adds nothing and closing
  // hands focus to the editor rather than back to what opened the picker.
  const added = useRef(false);
  useEffect(() => {
    if (request) added.current = false;
  }, [request]);
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const ids = useId();
  // The detail's first control, the one a phone's detail step starts on.
  const backButton = (): HTMLElement | null =>
    detail.current?.querySelector<HTMLElement>(".block-picker-back") ?? null;

  const spec = blocks.find((candidate) => candidate.component === current) ?? blocks[0];
  const optionId = (component: string): string => `${ids}-${component}`;

  // Keep the highlighted option in view as the arrows move it.
  useEffect(() => {
    if (!spec) return;
    document.getElementById(optionId(spec.component))?.scrollIntoView?.({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scroll only when the highlighted option changes, not on every render
  }, [spec?.component]);

  const add = (pick: EditorComponentSpec): void => {
    // Once per open: a second Enter or click while the dialog fades out must
    // not add the block twice.
    if (!pick.snippet || request === null || added.current) return;
    if (!insertBlock(pick.snippet, request.at)) {
      // Stay open either way, so nothing looks added when it was not.
      toast.error(
        canInsert()
          ? `${nameOf(pick)} could not be added. Its snippet in graft/editor did not read as content.`
          : "Open an entry to add a block to it.",
      );
      return;
    }
    added.current = true;
    onClose();
  };

  const showDetail = (component: string): void => {
    setCurrent(component);
    setStep("detail");
    // Only a phone hides the list; there, focus follows the step that shows.
    if (window.matchMedia?.(PHONE).matches) requestAnimationFrame(() => backButton()?.focus());
  };

  const showList = (): void => {
    setStep("list");
    requestAnimationFrame(() => list.current?.focus());
  };

  const onListKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (blocks.length === 0) return;
    const at = Math.max(
      0,
      blocks.findIndex((candidate) => candidate.component === spec?.component),
    );
    const to =
      event.key === "ArrowDown"
        ? at + 1
        : event.key === "ArrowUp"
          ? at - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? blocks.length - 1
              : undefined;
    if (to !== undefined) {
      event.preventDefault();
      setCurrent(blocks[Math.min(Math.max(to, 0), blocks.length - 1)]!.component);
    } else if (event.key === "ArrowRight" && spec) {
      // The keyboard's way to the detail a phone hides behind the list.
      event.preventDefault();
      showDetail(spec.component);
    } else if (event.key === "Enter" && spec) {
      event.preventDefault();
      add(spec);
    }
  };

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="block-picker"
        data-step={step}
        // Opened on a block's detail on a phone, the list is hidden: start on
        // the detail's first control instead.
        initialFocus={() => (step === "detail" ? backButton() : list.current)}
        finalFocus={() =>
          added.current
            ? (document.querySelector<HTMLElement>('[data-slot="rich-editor"] .ProseMirror') ??
              true)
            : true
        }
      >
        <DialogTitle>Add a block</DialogTitle>
        <DialogDescription>
          {shown?.at === "end"
            ? "It goes at the end of the page."
            : "It goes where your cursor is."}
        </DialogDescription>

        {blocks.length === 0 ? (
          <p className="block-picker-empty">
            This project has no blocks to add yet. A developer adds one by declaring a component
            with a snippet in graft/editor.
          </p>
        ) : (
          <div className="block-picker-body">
            <div
              ref={list}
              className="block-picker-list"
              role="listbox"
              aria-label="Blocks"
              aria-describedby={`${ids}-keys`}
              tabIndex={0}
              aria-activedescendant={spec ? optionId(spec.component) : undefined}
              onKeyDown={onListKey}
            >
              {blocks.map((block) => (
                <div
                  key={block.component}
                  id={optionId(block.component)}
                  role="option"
                  aria-selected={block.component === spec?.component}
                  className="block-picker-option"
                  onClick={() => showDetail(block.component)}
                  onDoubleClick={() => add(block)}
                >
                  <IconComponentBlock aria-hidden="true" />
                  <span className="block-picker-option-text">
                    <span className="block-picker-option-label">{nameOf(block)}</span>
                    {block.about ? (
                      <span className="block-picker-option-about">{block.about}</span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
            <span id={`${ids}-keys`} className="sr-only">
              Right arrow shows a block’s details. Enter adds it.
            </span>

            {spec ? (
              <section ref={detail} className="block-picker-detail" aria-label={nameOf(spec)}>
                <Button variant="ghost" size="sm" className="block-picker-back" onClick={showList}>
                  <IconBack />
                  All blocks
                </Button>
                <BlockExample spec={spec} />
                <h3 className="block-picker-title">{nameOf(spec)}</h3>
                {spec.about ? <p className="block-picker-about">{spec.about}</p> : null}
                {spec.useFor ? (
                  <p className="block-picker-use">
                    <span className="block-picker-use-lead">Use it for:</span> {spec.useFor}
                  </p>
                ) : null}
                {spec.howTo.length > 0 ? (
                  <ol className="block-picker-steps" aria-label="How to use it">
                    {spec.howTo.map((line, index) => (
                      // Two steps can read the same; a step's place is what tells them apart.
                      <li key={index}>{line}</li>
                    ))}
                  </ol>
                ) : null}
              </section>
            ) : null}
          </div>
        )}
        {spec ? (
          // Outside the scrolling detail, so a long how-to never hides it.
          <div className="dialog-footer block-picker-foot">
            <Button variant="primary" className="block-picker-add" onClick={() => add(spec)}>
              <IconPlus />
              <span className="block-picker-add-label">Add {nameOf(spec)}</span>
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The block as the canvas draws it, from the snippet that will be inserted.
 * A tall block is shrunk toward `FIT`, down to a floor that keeps its words
 * readable, and is never cut off: past the floor the detail scrolls.
 */
function BlockExample({ spec }: { spec: EditorComponentSpec }) {
  const frame = useRef<HTMLDivElement>(null);
  // The frame's unpadded inside. Its height is the scaled card's, so the
  // frame's own padding and border add to it rather than eat into it.
  const fitted = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = stage.current;
    const box = frame.current;
    const inner = fitted.current;
    if (!host || !box || !inner) return;
    const card = renderComponentPreview(spec.snippet ?? "");
    if (card) {
      host.replaceChildren(card);
    } else {
      // Not one component (a markdown snippet, say): the canvas would show
      // its source, so the example does too.
      const source = document.createElement("pre");
      source.className = "block-example-source";
      source.textContent = spec.snippet ?? "";
      host.replaceChildren(source);
    }

    const fit = (): void => {
      host.style.width = "";
      host.style.transform = "";
      inner.style.height = "";
      const natural = host.offsetHeight;
      // Zero while hidden (the phone's list step); measured again once shown.
      if (natural <= FIT) return;
      const scale = Math.max(MIN_SCALE, FIT / natural);
      host.style.width = `${100 / scale}%`;
      host.style.transform = `scale(${scale})`;
      inner.style.height = `${host.offsetHeight * scale}px`;
    };
    fit();

    // Again when the frame's width changes: a narrower window or the phone's
    // detail step showing makes the same block taller.
    if (typeof ResizeObserver === "undefined") return;
    let width = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      fit();
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [spec]);

  return (
    // Inert: an example to look at, with nothing to click or tab to.
    <div ref={frame} className="block-example" inert>
      <div ref={fitted} className="rich block-example-fit">
        <div ref={stage} className="ProseMirror block-example-stage" />
      </div>
    </div>
  );
}

/** The height, in pixels, a tall example is shrunk toward. */
const FIT = 240;
/** How far an example may shrink: 17px canvas type stays at 13px or more. */
const MIN_SCALE = 0.77;
