// @vitest-environment jsdom
/**
 * A signed-out visitor sees the sign-in screen and nothing else. Studio used
 * to draw its shell first, as "Local editor", and swap in the sign-in only
 * once its own requests came back refused.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioApp } from "./app";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: Root;
let shellSeen: boolean;
let observer: MutationObserver;

function respond(signedIn: boolean) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/auth/session")) {
      return Response.json({
        user: null,
        methods: { github: false, invite: true, password: true },
        setup: null,
      });
    }
    if (!signedIn) {
      return Response.json(
        { error: "UNAUTHORIZED", message: "This Studio requires authentication." },
        { status: 401 },
      );
    }
    return Response.json({}, { status: 500 });
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  shellSeen = false;
  observer = new MutationObserver(() => {
    if (host.querySelector(".shell")) shellSeen = true;
  });
  observer.observe(host, { childList: true, subtree: true });
});

afterEach(() => {
  observer.disconnect();
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** Lets the stubbed requests answer and React draw what they lead to. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  }
}

describe("StudioApp", () => {
  it("shows a signed-out visitor the sign-in screen without drawing the shell first", async () => {
    vi.stubGlobal("fetch", respond(false));
    act(() => root.render(<StudioApp />));
    expect(host.querySelector(".shell")).toBeNull();
    await settle();
    expect(host.textContent).toContain("Sign in to edit");
    expect(host.querySelector("#signin-password")).not.toBeNull();
    expect(shellSeen).toBe(false);
  });

  it("still draws the shell when the first request fails for another reason", async () => {
    vi.stubGlobal("fetch", respond(true));
    act(() => root.render(<StudioApp />));
    await settle();
    expect(host.querySelector(".shell")).not.toBeNull();
    expect(host.textContent).not.toContain("Sign in to edit");
  });
});
