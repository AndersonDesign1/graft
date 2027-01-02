/**
 * How anything on the site drops down: the landing page's questions, the
 * changelog's groups and changes, and the Select's menu.
 *
 * Opening, the body grows to its content's height and the content settles in a
 * beat later, a little from above. Closing is quicker: the content fades first
 * and the body folds up under it. Both start from where the last one got to,
 * so a second click halfway turns it around instead of jumping.
 */
const SETTLE = "cubic-bezier(0.23, 1, 0.32, 1)";

const isStill = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

function stop(body: HTMLElement, content: HTMLElement | null): void {
  for (const running of [...body.getAnimations(), ...(content?.getAnimations() ?? [])]) {
    running.cancel();
  }
}

export interface Fold {
  /** The box that changes height. It clips what does not fit. */
  body: HTMLElement;
  /** What is in it. */
  content: HTMLElement | null;
  /** Whether the body is on screen now, closing included. */
  shown: boolean;
  /** Put the body on screen at its full height. */
  show: () => void;
  /** Take it off screen, once it has folded up. */
  hide: () => void;
}

export function fold({ body, content, shown, show, hide }: Fold, open: boolean): void {
  if (isStill()) {
    stop(body, content);
    if (open) show();
    else hide();
    return;
  }

  const from = shown ? body.getBoundingClientRect().height : 0;
  // Read how visible the content is before stopping it.
  const moving = (content?.getAnimations().length ?? 0) > 0;
  const seen = moving && content ? Number(getComputedStyle(content).opacity) : open ? 0 : 1;
  stop(body, content);
  show();
  const to = open ? body.offsetHeight : 0;

  const height = body.animate(
    [{ height: `${from}px` }, { height: `${to}px` }],
    open
      ? { duration: 420, easing: SETTLE }
      : { duration: 280, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
  );
  if (open) {
    content?.animate(
      moving
        ? [{ opacity: seen }, { opacity: 1 }]
        : [
            { opacity: 0, transform: "translateY(-0.375rem)" },
            { opacity: 1, transform: "none" },
          ],
      {
        duration: moving ? 240 : 360,
        delay: moving ? 0 : 70,
        easing: SETTLE,
        fill: "backwards",
      },
    );
    return;
  }
  content?.animate([{ opacity: seen }, { opacity: 0 }], {
    duration: 160,
    easing: "cubic-bezier(0.4, 0, 1, 1)",
    fill: "forwards",
  });
  height.addEventListener("finish", () => {
    stop(body, content);
    hide();
  });
}

/** Open, and not on its way shut. */
export const isUnfolded = (details: HTMLDetailsElement): boolean =>
  details.open && details.dataset.closing === undefined;

/**
 * Fold a `<details>`. It has to stay `open` until it has folded up, so it says
 * `data-closing` meanwhile, for a marker that turns with it.
 */
export function foldDetails(
  details: HTMLDetailsElement,
  body: HTMLElement | null,
  open: boolean,
): void {
  if (!body) {
    details.open = open;
    return;
  }
  const shown = details.open;
  if (open) delete details.dataset.closing;
  else details.dataset.closing = "";
  fold(
    {
      body,
      content: body.firstElementChild instanceof HTMLElement ? body.firstElementChild : null,
      shown,
      show: () => {
        details.open = true;
      },
      hide: () => {
        details.open = false;
        delete details.dataset.closing;
      },
    },
    open,
  );
}

/** Open or close a `<details>` at once, ending any fold it is in. */
export function setDetails(
  details: HTMLDetailsElement,
  body: HTMLElement | null,
  open: boolean,
): void {
  if (body)
    stop(body, body.firstElementChild instanceof HTMLElement ? body.firstElementChild : null);
  delete details.dataset.closing;
  details.open = open;
}
