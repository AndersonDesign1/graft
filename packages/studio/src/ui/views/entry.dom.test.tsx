// @vitest-environment jsdom
/**
 * The entry page's publish button sends the draft version the editor holds,
 * so a draft rewritten by someone else since is refused.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as Array<{ path: string; body: Record<string, unknown> }>);

vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api")>()),
  api: vi.fn(async (path: string, init?: { body?: string }) => {
    calls.push({ path, body: init?.body ? JSON.parse(init.body) : {} });
    if (path.startsWith("/entry")) {
      return {
        collection: "posts",
        slug: "a",
        path: "posts/a.mdx",
        data: { title: "A" },
        body: "",
        raw: "---\ntitle: A\n---\n",
        version: "draft-sha",
        status: "modified",
        conflict: false,
      };
    }
    if (path.startsWith("/drafts/publish"))
      return { published: [], tookTheirs: [], action: "publish" };
    return { versions: [], items: [] };
  }),
}));

const studio = vi.hoisted(() => ({
  schema: {
    data: { collections: [{ name: "posts", fields: [{ name: "title", type: "string" }] }] },
  },
  drafts: {
    data: {
      publish: "publish",
      canPublish: true,
      changes: [
        {
          path: "posts/a.mdx",
          collection: "posts",
          slug: "a",
          title: "A",
          kind: "modified",
          conflict: false,
          version: "draft-sha",
        },
      ],
      reviews: [],
    },
    refresh: () => {},
  },
  workspace: { data: undefined },
  publish: "publish",
  navigate: () => {},
  openPublish: () => {},
}));

vi.mock("../lib/studio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/studio")>()),
  useStudio: () => studio,
  useCanPublish: () => true,
}));

const { EntryView } = await import("./entry");
const { ConfirmProvider } = await import("../components/ui/confirm");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  calls.length = 0;
  Element.prototype.scrollIntoView = () => {};
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("EntryView publish button", () => {
  it("sends the draft version it holds", async () => {
    await act(async () =>
      root.render(
        <ConfirmProvider>
          <EntryView collection="posts" slug="a" />
        </ConfirmProvider>,
      ),
    );
    const button = document.querySelector<HTMLButtonElement>(".entry-bar-publish");
    expect(button).not.toBeNull();
    await act(async () => button!.click());

    const sent = calls.find((c) => c.path === "/drafts/publish");
    expect(sent?.body).toEqual({
      paths: ["posts/a.mdx"],
      expected: { "posts/a.mdx": "draft-sha" },
    });
  });
});
