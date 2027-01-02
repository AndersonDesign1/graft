import { setRequestPeer } from "@usegraft/core/contracts";
import { describe, expect, it, vi } from "vitest";

// The sign-in route reads accounts from Postgres and checks a scrypt hash.
// Both are replaced so the test exercises only the per-client limit.
vi.mock("@usegraft/core/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@usegraft/core/db")>();
  const account = (email: string) => ({
    id: email,
    email,
    name: null,
    role: "editor" as const,
    owner: false,
    hasPassword: true,
    createdAt: new Date(0),
    passwordHash: `hash-of-correct-password`,
    lockedUntil: null,
  });
  return {
    ...real,
    accountForSignIn: vi.fn(async (_db: unknown, email: string) => account(email.toLowerCase())),
    countPasswordTry: vi.fn(async () => ({ passwordHash: "hash-of-correct-password" })),
    finishSignIn: vi.fn(async () => true),
  };
});
vi.mock("./accounts", async (importOriginal) => {
  const real = await importOriginal<typeof import("./accounts")>();
  return {
    ...real,
    decoyHash: async () => "decoy",
    verifyPassword: async (password: string) => password === "correct-password",
  };
});

const { createStudioHandler } = await import("./handler");

const ORIGIN = "https://cms.test";

// SAFETY: the mocked account functions never read the database.
const fakeDb = {} as never;

function build(trustedProxyHops = 0) {
  return createStudioHandler({
    db: fakeDb,
    collections: {},
    contentDir: "/tmp/graft-none",
    uiBasePath: "/studio",
    editors: { secret: "s".repeat(40), accounts: { db: fakeDb }, trustedProxyHops },
  });
}

function signIn(
  handler: ReturnType<typeof build>,
  who: { email: string; password: string; peer: string; forwardedFor?: string | undefined },
): Promise<Response> {
  const headers = new Headers({ origin: ORIGIN, "content-type": "application/json" });
  if (who.forwardedFor) headers.set("x-forwarded-for", who.forwardedFor);
  const request = new Request(`${ORIGIN}/api/studio/v1/auth/sign-in`, {
    method: "POST",
    headers,
    body: JSON.stringify({ email: who.email, password: who.password }),
  });
  setRequestPeer(request, who.peer);
  return handler(request);
}

async function wrongTwentyTimes(
  handler: ReturnType<typeof build>,
  email: string,
  peer: string,
  forwardedFor?: string,
) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await signIn(handler, {
      email,
      password: "wrong-password",
      peer,
      forwardedFor,
    });
    expect(response.status).toBe(401);
  }
}

describe("sign-in limit behind a reverse proxy", () => {
  it.each(["127.0.0.1", "10.0.0.7", "::1"])(
    "does not pause everyone when one visitor fails through the proxy at %s",
    async (proxy) => {
      const handler = build();
      await wrongTwentyTimes(handler, "stranger@cms.test", proxy);
      const other = await signIn(handler, {
        email: "ana@cms.test",
        password: "correct-password",
        peer: proxy,
      });
      expect(other.status).toBe(200);
    },
  );

  it("still pauses a public address after twenty wrong passwords", async () => {
    const handler = build();
    await wrongTwentyTimes(handler, "stranger@cms.test", "203.0.113.5");
    const same = await signIn(handler, {
      email: "ana@cms.test",
      password: "correct-password",
      peer: "203.0.113.5",
    });
    expect(same.status).toBe(401);
  });

  it("gives each forwarded visitor a bucket of their own with one trusted proxy", async () => {
    const handler = build(1);
    await wrongTwentyTimes(handler, "stranger@cms.test", "10.0.0.7", "198.51.100.1");
    const paused = await signIn(handler, {
      email: "ana@cms.test",
      password: "correct-password",
      peer: "10.0.0.7",
      forwardedFor: "198.51.100.1",
    });
    expect(paused.status).toBe(401);
    const other = await signIn(handler, {
      email: "ana@cms.test",
      password: "correct-password",
      peer: "10.0.0.7",
      forwardedFor: "198.51.100.2",
    });
    expect(other.status).toBe(200);
  });
});
