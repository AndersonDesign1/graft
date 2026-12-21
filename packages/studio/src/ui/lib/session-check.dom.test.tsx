// @vitest-environment jsdom
/**
 * Studio asks whether the visitor may use it before drawing the shell, so a
 * signed-out visitor never sees the workspace on the way to signing in.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSessionCheck, type SessionCheck } from "./session-check";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: Root;
let seen: SessionCheck[];

function Probe({ skip = false }: { skip?: boolean }) {
  const state = useSessionCheck(skip);
  seen.push(state);
  return <span>{state}</span>;
}

/** Answers every Studio request with this status. */
function answer(status: number): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      status === 401
        ? Response.json(
            { error: "UNAUTHORIZED", message: "Studio API requires authentication on this host." },
            { status },
          )
        : Response.json({}, { status }),
    ),
  );
}

/** Lets the stubbed request answer and React draw what it leads to. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  }
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  seen = [];
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("useSessionCheck", () => {
  it("goes from checking to signed out, never through ready, for a signed-out visitor", async () => {
    answer(401);
    act(() => root.render(<Probe />));
    expect(host.textContent).toBe("checking");
    await settle();
    expect(host.textContent).toBe("signed-out");
    expect(seen).not.toContain("ready");
  });

  it("is ready once the workspace answers", async () => {
    answer(200);
    act(() => root.render(<Probe />));
    await settle();
    expect(host.textContent).toBe("ready");
  });

  it("is ready when the first request fails for another reason, so the shell can show it", async () => {
    answer(500);
    act(() => root.render(<Probe />));
    await settle();
    expect(host.textContent).toBe("ready");
  });

  it("asks nothing when told to skip", async () => {
    answer(401);
    act(() => root.render(<Probe skip />));
    await settle();
    expect(host.textContent).toBe("ready");
    expect(fetch).not.toHaveBeenCalled();
  });
});
