import { fold } from "./fold";

/**
 * Runs the markup `Select` renders (components/select.tsx): the list opens
 * under its button, and answers the pointer and the keys a native select does.
 */
export interface SelectControl {
  /** The chosen option's value. */
  value(): string;
  /** Show a value as chosen without calling `onChange`. False if it is not an option. */
  show(value: string): boolean;
}

/** How long typed letters count as one word when finding an option by name. */
const TYPING_MS = 600;

export function setUpSelect(
  root: HTMLElement,
  { signal, onChange }: { signal: AbortSignal; onChange: (value: string) => void },
): SelectControl | undefined {
  const button = root.querySelector<HTMLButtonElement>("[role=combobox]");
  const menu = root.querySelector<HTMLElement>("[data-select-menu]");
  const list = root.querySelector<HTMLElement>("[role=listbox]");
  const label = root.querySelector<HTMLElement>("[data-select-value]");
  const options = [...root.querySelectorAll<HTMLElement>("[role=option]")];
  if (!button || !menu || !list || !label || options.length === 0) return undefined;

  let active = 0;
  let typed = "";
  let typedAt = 0;

  // The menu is still on screen while it folds up, so the button says it.
  const isOpen = () => button.getAttribute("aria-expanded") === "true";
  const chosen = () =>
    Math.max(
      0,
      options.findIndex((option) => option.getAttribute("aria-selected") === "true"),
    );

  function moveTo(index: number): void {
    options[active]?.removeAttribute("data-active");
    active = Math.min(Math.max(index, 0), options.length - 1);
    const option = options[active]!;
    option.setAttribute("data-active", "");
    button!.setAttribute("aria-activedescendant", option.id);
    // Scroll the list alone: scrollIntoView would move the page with it.
    const { offsetTop: top, offsetHeight: height } = option;
    if (top < list!.scrollTop) list!.scrollTop = top;
    else if (top + height > list!.scrollTop + list!.clientHeight) {
      list!.scrollTop = top + height - list!.clientHeight;
    }
  }

  function toggle(open: boolean): void {
    fold(
      {
        body: menu!,
        content: list!,
        shown: !menu!.hidden,
        show: () => {
          menu!.hidden = false;
        },
        hide: () => {
          menu!.hidden = true;
        },
      },
      open,
    );
  }

  function open(): void {
    toggle(true);
    button!.setAttribute("aria-expanded", "true");
    moveTo(chosen());
  }

  function close(): void {
    if (!isOpen()) return;
    toggle(false);
    button!.setAttribute("aria-expanded", "false");
    button!.removeAttribute("aria-activedescendant");
  }

  function mark(index: number): void {
    options.forEach((option, at) => option.setAttribute("aria-selected", String(at === index)));
    label!.textContent = options[index]!.textContent;
  }

  function pick(index: number): void {
    const changed = index !== chosen();
    mark(index);
    close();
    if (changed) onChange(options[index]!.dataset.value ?? "");
  }

  /** The next option that starts with the letters typed in the last moment. */
  function find(letter: string, now: number): void {
    typed = now - typedAt > TYPING_MS ? letter : typed + letter;
    typedAt = now;
    // One letter steps on from here; a longer word may still match this option.
    const from = typed.length === 1 ? active + 1 : active;
    const order = options.map((_, step) => (from + step) % options.length);
    const match = order.find((index) =>
      options[index]!.textContent?.trim().toLowerCase().startsWith(typed),
    );
    if (match !== undefined) moveTo(match);
  }

  function onKey(event: KeyboardEvent): void {
    const { key } = event;
    if (event.ctrlKey || event.metaKey) return;
    const isLetter = key.length === 1 && key !== " ";

    if (!isOpen()) {
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(key) && !isLetter) return;
      event.preventDefault();
      open();
      if (key === "Home") moveTo(0);
      if (key === "End") moveTo(options.length - 1);
      if (isLetter) find(key.toLowerCase(), event.timeStamp);
      return;
    }

    if (key === "Tab") {
      // As a native select does: leaving takes the option you were on.
      pick(active);
      return;
    }
    if (key === "ArrowUp" && event.altKey) pick(active);
    else if (key === "ArrowDown") moveTo(active + 1);
    else if (key === "ArrowUp") moveTo(active - 1);
    else if (key === "PageDown") moveTo(active + 8);
    else if (key === "PageUp") moveTo(active - 8);
    else if (key === "Home") moveTo(0);
    else if (key === "End") moveTo(options.length - 1);
    else if (key === "Enter" || key === " ") pick(active);
    else if (key === "Escape") close();
    else if (isLetter) find(key.toLowerCase(), event.timeStamp);
    else return;
    event.preventDefault();
  }

  button.addEventListener("click", () => (isOpen() ? close() : open()), { signal });
  button.addEventListener("keydown", onKey, { signal });
  button.addEventListener("blur", close, { signal });
  // Keep focus on the button while the pointer is in the list, so it stays open.
  list.addEventListener("mousedown", (event) => event.preventDefault(), { signal });
  options.forEach((option, index) => {
    option.addEventListener("click", () => isOpen() && pick(index), { signal });
    option.addEventListener("pointermove", () => isOpen() && index !== active && moveTo(index), {
      signal,
    });
  });

  return {
    value: () => options[chosen()]!.dataset.value ?? "",
    show(value) {
      const index = options.findIndex((option) => option.dataset.value === value);
      if (index === -1) return false;
      mark(index);
      return true;
    },
  };
}
