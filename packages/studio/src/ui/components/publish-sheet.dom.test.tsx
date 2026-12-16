// @vitest-environment jsdom
/**
 * The publish sheet sends the draft version of every change it listed, a
 * deletion as null, so a draft rewritten after the person looked is refused.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as Array<{ path: string; body: Record<string, unknown> }>);

vi.mock("../lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/api")>()),
  api: vi.fn(async (path: string, init?: { body?: string }) => {
    calls.push({ path, body: init?.body ? JSON.parse(init.body) : {} });
    return { published: [], tookTheirs: [], action: "publish" };
  }),
}));

const studio = vi.hoisted(() => ({
  schema: { data: { collections: [{ name: "posts", fields: [] }] } },
  drafts: {
    data: {
      publish: "publish",
      canPublish: true,
      reviews: [],
      changes: [
        {
          path: "posts/a.mdx",
          collection: "posts",
          slug: "a",
          title: "A",
          kind: "modified",
          conflict: false,
          version: "sha-a",
        },
        {
          path: "posts/gone.mdx",
          collection: "posts",
          slug: "gone",
          title: "Gone",
          kind: "deleted",
          conflict: false,
          version: null,
        },
      ],
    },
    error: null,
    refresh: () => {},
  },
  workspace: { data: undefined },
  publish: "publish",
  navigate: () => {},
}));

vi.mock("../lib/studio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/studio")>()),
  useStudio: () => studio,
}));

const { PublishSheet } = await import("./publish-sheet");
const { ConfirmProvider } = await import("./ui/confirm");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  calls.length = 0;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("PublishSheet", () => {
  it("sends the version of each listed change, and null for a deletion", async () => {
    act(() =>
      root.render(
        <ConfirmProvider>
          <PublishSheet open onOpenChange={() => {}} onDone={() => {}} />
        </ConfirmProvider>,
      ),
    );
    const publish = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith("Publish 2"),
    );
    expect(publish).toBeDefined();
    await act(async () => publish!.click());

    const sent = calls.find((c) => c.path === "/drafts/publish");
    expect(sent?.body.expected).toEqual({ "posts/a.mdx": "sha-a", "posts/gone.mdx": null });
  });
});
