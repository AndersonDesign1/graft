// @vitest-environment jsdom
/**
 * The palette's entry search, typed word by word. Each keystroke clears the
 * last search's hits while cmdk still has a group sort queued for them; when
 * the Entries group unmounted in that moment, the sort read a group cmdk had
 * dropped and the whole Studio crashed on the second word.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api")>()),
  api: vi.fn(async (path: string) => {
    const q = new URLSearchParams(path.split("?")[1]).get("q") ?? "";
    return {
      items: [
        {
          path: `docs/${q}-one.mdx`,
          collection: "docs",
          slug: `${q}-one`,
          title: `Graft ${q} one`,
        },
        {
          path: `docs/${q}-two.mdx`,
          collection: "docs",
          slug: `${q}-two`,
          title: `Graft ${q} two`,
        },
      ],
    };
  }),
}));

// One object for every render, as Studio's provider gives: a fresh schema on
// each render would rerun the search effect without end.
const studio = vi.hoisted(() => ({
  schema: { data: { collections: [{ name: "docs", authority: "file" }] } },
  drafts: { data: { changes: [] } },
  workspace: { data: undefined },
  publish: undefined,
  navigate: () => {},
  openPublish: () => {},
  openCreate: () => {},
}));

vi.mock("../lib/studio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/studio")>()),
  useStudio: () => studio,
}));

const { CommandPalette } = await import("./palette");

// React reports act() use only where this flag is set.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const errors: unknown[] = [];
const onError = (event: ErrorEvent) => errors.push(event.error);

beforeEach(() => {
  vi.useFakeTimers();
  // cmdk scrolls the selected item into view, which jsdom does not implement.
  Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.addEventListener("error", onError);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host, { onUncaughtError: (error) => errors.push(error) });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  window.removeEventListener("error", onError);
  errors.length = 0;
  vi.useRealTimers();
});

/** Types the value into the palette's search box the way React sees typing. */
function type(value: string) {
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Lets the debounced search answer and every queued update finish. */
async function settle() {
  await act(async () => {
    // Past the palette's 120 ms debounce, then the mocked answers.
    await vi.advanceTimersByTimeAsync(200);
  });
}

describe("CommandPalette entry search", () => {
  it("stays mounted when a second word replaces the first word's hits", async () => {
    act(() => root.render(<CommandPalette open onOpenChange={() => {}} components={[]} />));
    type("gr");
    await settle();
    expect(document.body.textContent).toContain("Graft gr one");

    type("gr ag");
    await settle();
    type("gr agents");
    await settle();

    expect(errors).toEqual([]);
    expect(document.querySelector("[cmdk-input]")).not.toBeNull();
    expect(document.body.textContent).toContain("Graft gr agents one");
  });
});
