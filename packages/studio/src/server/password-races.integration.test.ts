/**
 * Integration: two things happening to one password at once, against a live
 * database (opt-in). Checking a password takes a while, so each test holds a
 * request there and lets something else land first.
 * Run with: RUN_INTEGRATION=1 and DATABASE_URL set.
 */
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  acceptInvite,
  accountForSignIn,
  createDb,
  createInvite,
  createPasswordReset,
  runMigrations,
  type Database,
  type DbHandle,
} from "@usegraft/core/db";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** While `held` is set, password checks wait on it, and `waiting` counts them. */
const checks = vi.hoisted(() => ({
  held: null as Promise<void> | null,
  waiting: 0,
  onWait: (_waiting: number): void => {},
}));
vi.mock("../accounts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../accounts")>();
  return {
    ...real,
    verifyPassword: async (...args: Parameters<typeof real.verifyPassword>) => {
      if (checks.held) {
        checks.waiting += 1;
        checks.onWait(checks.waiting);
        await checks.held;
      }
      return real.verifyPassword(...args);
    },
  };
});

const { hashPassword } = await import("../accounts");
const { createEditorAuth } = await import("../editor-auth");

const here = fileURLToPath(new URL(".", import.meta.url));
try {
  process.loadEnvFile(resolve(here, "../../../../.env"));
} catch {
  /* no .env present */
}
const runIntegration = process.env.RUN_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);
const TIMEOUT = 60_000;
const ORIGIN = "http://localhost";
const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = "the old password";

describe.skipIf(!runIntegration)("a password that changes while it is being checked", () => {
  let admin: DbHandle;
  let scratch: DbHandle | undefined;
  const name = `graft_it_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  let db: Database;
  let auth: ReturnType<typeof createEditorAuth>;

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL as string);
    admin = createDb(url.toString());
    try {
      await admin.sql.unsafe(`create database ${name}`);
    } catch (error) {
      // As in accounts.integration.test.ts: a role that can't create a
      // database skips these locally, and fails the run in CI.
      if (process.env.CI) throw error;
      return;
    }
    url.pathname = `/${name}`;
    await runMigrations(url.toString());
    scratch = createDb(url.toString());
    db = scratch.db;
    auth = createEditorAuth({ secret: "s".repeat(40), uiBasePath: "", accounts: { db } });
  }, TIMEOUT);

  afterEach(() => {
    checks.held = null;
  });

  afterAll(async () => {
    await scratch?.close();
    await admin.sql.unsafe(`drop database if exists ${name} with (force)`);
    await admin.close();
  }, TIMEOUT);

  /** Hold the next password checks until `release`; resolves once `count` are waiting. */
  function hold() {
    let release = (): void => {};
    checks.waiting = 0;
    checks.held = new Promise((done) => {
      release = done;
    });
    const waiting = (count: number) =>
      new Promise<void>((done) => {
        if (checks.waiting >= count) return done();
        checks.onWait = (n) => {
          if (n >= count) done();
        };
      });
    return {
      waiting,
      release: () => {
        checks.held = null;
        release();
      },
    };
  }

  async function post(route: string, body: unknown, cookie?: string): Promise<Response> {
    const response = await auth.handle(
      new Request(`${ORIGIN}/api/studio/v1/auth/${route}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: ORIGIN,
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    if (!response) throw new Error(`${route} is not an auth route`);
    return response;
  }

  /** A new person with PASSWORD, and a function that resets it to another. */
  async function person(email: string) {
    const invite = { email, role: "editor" as const, invitedById: null };
    const expiresAt = new Date(Date.now() + DAY);
    await createInvite(db, { ...invite, tokenHash: `invite ${email}`, expiresAt });
    const joined = await acceptInvite(db, {
      tokenHash: `invite ${email}`,
      passwordHash: await hashPassword(PASSWORD),
    });
    if (!joined.ok) throw new Error("the invitation was not accepted");
    const tokenHash = `reset ${email}`;
    const reset = async () => {
      const accountId = joined.account.id;
      await createPasswordReset(db, { accountId, tokenHash, invitedById: null, expiresAt });
      const passwordHash = await hashPassword("the reset password");
      expect((await acceptInvite(db, { tokenHash, passwordHash })).ok).toBe(true);
      return passwordHash;
    };
    return { email, reset };
  }

  async function signedInCookie(email: string): Promise<string> {
    const response = await post("sign-in", { email, password: PASSWORD });
    expect(response.status).toBe(200);
    return response.headers.get("set-cookie")?.split(";")[0] ?? "";
  }

  it("starts no session for the old password once a reset has landed", async (ctx) => {
    if (!scratch) return ctx.skip();
    const ana = await person("ana@x.test");
    const check = hold();
    const signingIn = post("sign-in", { email: ana.email, password: PASSWORD });
    await check.waiting(1);
    await ana.reset();
    check.release();
    const response = await signingIn;
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
    const [row] = await scratch.sql`select count(*)::int as n from studio_sessions s
      join studio_users u on u.id = s.user_id where u.email = ${ana.email}`;
    expect(row?.n).toBe(0);
  });

  it("counts guesses sent together before any of them is checked", async (ctx) => {
    if (!scratch) return ctx.skip();
    const { email } = await person("ben@x.test");
    const check = hold();
    const guesses = Array.from({ length: 5 }, (_, i) =>
      post("sign-in", { email, password: `guess ${i}` }),
    );
    await check.waiting(5);
    const sixth = post("sign-in", { email, password: PASSWORD });
    await check.waiting(6);
    check.release();
    for (const guess of guesses) expect((await guess).status).toBe(401);
    expect((await sixth).status).toBe(401);
  });

  it("keeps a reset that lands while the old password is being changed", async (ctx) => {
    if (!scratch) return ctx.skip();
    const cy = await person("cy@x.test");
    const cookie = await signedInCookie(cy.email);
    const check = hold();
    const change = { current: PASSWORD, next: "a third password" };
    const changing = post("password", change, cookie);
    await check.waiting(1);
    const reset = await cy.reset();
    check.release();
    expect((await changing).status).toBe(401);
    expect((await accountForSignIn(db, cy.email))?.passwordHash).toBe(reset);
  });

  it("stops guesses at the current password after five", async (ctx) => {
    if (!scratch) return ctx.skip();
    const { email } = await person("di@x.test");
    const cookie = await signedInCookie(email);
    const next = "a third password";
    for (let i = 0; i < 5; i += 1) {
      expect((await post("password", { current: `guess ${i}`, next }, cookie)).status).toBe(401);
    }
    const paused = await post("password", { current: PASSWORD, next }, cookie);
    expect(paused.status).toBe(429);
    expect(await paused.json()).toMatchObject({ error: "RATE_LIMITED" });
  });
});
