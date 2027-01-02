import * as crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const { createActorResolver } = await import("./resolver");

const bearer = (token: string) =>
  new Request("https://api.test/", { headers: { authorization: `Bearer ${token}` } });

describe("dev token comparison", () => {
  it("compares in constant time, and still tells a right token from a wrong one", async () => {
    const resolve = createActorResolver({
      devTokens: { "dev-secret": { kind: "human", id: "owner", scopes: [] } },
    });
    vi.mocked(crypto.timingSafeEqual).mockClear();
    await expect(resolve(bearer("dev-secret"))).resolves.toMatchObject({ id: "owner" });
    expect(crypto.timingSafeEqual).toHaveBeenCalled();
    for (const wrong of ["dev-secreT", "dev-secret-and-more", "d"]) {
      await expect(resolve(bearer(wrong))).rejects.toMatchObject({ code: "TOKEN_INVALID" });
    }
  });
});
