import { afterEach, describe, expect, it, vi } from "vitest";
import { nextVersionAdvice, withGraft } from "./next-config";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("withGraft", () => {
  it("returns the app's config as it was written", () => {
    const config = { reactStrictMode: true, serverExternalPackages: ["sharp"] };
    expect(withGraft(config, { nextVersion: "16.3.8" })).toEqual(config);
    expect(withGraft(config, { nextVersion: "not-a-version" })).toEqual(config);
  });

  it("warns once, however many times the config is loaded", async () => {
    vi.resetModules();
    const fresh = await import("./next-config");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fresh.withGraft({}, { nextVersion: "15.5.23" });
    fresh.withGraft({}, { nextVersion: "15.5.23" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain("Upgrade to 15.5.24 or later.");
  });
});

describe("nextVersionAdvice", () => {
  it("is silent from the patched releases on", () => {
    expect(nextVersionAdvice("15.5.24")).toBeNull();
    expect(nextVersionAdvice("15.6.0")).toBeNull();
    expect(nextVersionAdvice("16.3.3")).toBeNull();
    expect(nextVersionAdvice("17.0.0")).toBeNull();
  });

  it("names the release to upgrade to below them", () => {
    expect(nextVersionAdvice("15.5.23")).toBe(
      "Next.js 15.5.23 has known critical security advisories. Upgrade to 15.5.24 or later.",
    );
    expect(nextVersionAdvice("16.2.9")).toContain("Upgrade to 16.3.3 or later.");
  });

  it("says 14 is not supported, and points at the guide for running it anyway", () => {
    expect(nextVersionAdvice("14.2.35")).toBe(
      "Graft does not support Next.js 14. It no longer gets security fixes, and 14.2.35 has critical advisories that will not be fixed on 14. Upgrade to 15.5.24 or 16.3.3 or later. Until you can, see https://graft.page/docs/next#run-graft-on-nextjs-14.",
    );
  });

  it("counts a prerelease of a patched release as before it", () => {
    expect(nextVersionAdvice("16.3.3-canary.1")).toContain("Upgrade to 16.3.3 or later.");
    expect(nextVersionAdvice("15.5.24-rc.0")).toContain("Upgrade to 15.5.24 or later.");
    expect(nextVersionAdvice("16.4.0-canary.15")).toBeNull();
  });

  it("says what is supported below 14.2", () => {
    expect(nextVersionAdvice("14.1.4")).toBe(
      "Graft supports Next.js 15 and 16. This app has 14.1.4.",
    );
  });
});
