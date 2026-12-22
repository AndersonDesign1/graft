/**
 * Studio accounts: people who sign in with an email and password, the
 * sessions their browsers hold, and the invitations that bring them in.
 *
 * Passwords are hashed by the caller (Studio), so this module never sees one.
 * Session and invite tokens arrive as SHA-256 hashes for the same reason: a
 * copy of these tables signs nobody in.
 */
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import type { Database } from "./client";
import { studioInvites, studioSessions, studioUsers, type StudioUserRow } from "./schema";

export type AccountRole = "viewer" | "contributor" | "editor" | "admin";

export interface StudioAccount {
  id: string;
  email: string;
  name: string | null;
  role: AccountRole;
  owner: boolean;
  /** False for an account made by single sign-on that never chose a password. */
  hasPassword: boolean;
  createdAt: Date;
}

/**
 * The stored password of an account that has none, such as one made by a
 * single sign-on. It is not a hash, so no password matches it.
 */
export const NO_PASSWORD_HASH = "none";

export interface StudioInvite {
  id: string;
  email: string;
  name: string | null;
  role: AccountRole;
  invitedById: string | null;
  createdAt: Date;
  expiresAt: Date;
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

function account(row: StudioUserRow): StudioAccount {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role as AccountRole,
    owner: row.owner,
    hasPassword: row.passwordHash !== NO_PASSWORD_HASH,
    createdAt: row.createdAt,
  };
}

function invite(row: typeof studioInvites.$inferSelect): StudioInvite {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role as AccountRole,
    invitedById: row.invitedById,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

/** Serialises changes to who has access, so two requests can't both pass a "last admin" check. */
async function lockAccounts(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('graft-studio-accounts'))`);
}

const active = isNull(studioUsers.disabledAt);
const sameEmail = (email: string) => sql`lower(${studioUsers.email}) = lower(${email})`;

/** How many people can sign in. Zero means Studio is waiting for its owner. */
export async function countAccounts(db: Database): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(studioUsers)
    .where(active);
  return row?.n ?? 0;
}

/**
 * The first account, an admin marked as the owner. Null when someone got
 * there first: there is only ever one first visit.
 */
export async function createOwner(
  db: Database,
  input: { email: string; name?: string; passwordHash: string },
): Promise<StudioAccount | null> {
  return db.transaction(async (tx) => {
    await lockAccounts(tx);
    const [existing] = await tx.select({ id: studioUsers.id }).from(studioUsers).limit(1);
    if (existing) return null;
    const [row] = await tx
      .insert(studioUsers)
      .values({
        email: input.email,
        name: input.name ?? null,
        role: "admin",
        owner: true,
        passwordHash: input.passwordHash,
      })
      .returning();
    return row ? account(row) : null;
  });
}

/**
 * An account for someone whose verified email is at a domain that joins on
 * its own. Null when that email has ever had an account: someone an admin
 * removed stays removed. Null too before the owner exists, so the first
 * visit can still claim the Studio.
 */
export async function autoJoinAccount(
  db: Database,
  input: { email: string; name?: string; role: AccountRole; passwordHash: string },
): Promise<StudioAccount | null> {
  return db.transaction(async (tx) => {
    await lockAccounts(tx);
    const [anyone] = await tx.select({ id: studioUsers.id }).from(studioUsers).limit(1);
    if (!anyone) return null;
    const [known] = await tx
      .select({ id: studioUsers.id })
      .from(studioUsers)
      .where(sameEmail(input.email))
      .limit(1);
    if (known) return null;
    const [row] = await tx
      .insert(studioUsers)
      .values({
        email: input.email,
        name: input.name ?? null,
        role: input.role,
        passwordHash: input.passwordHash,
      })
      .returning();
    return row ? account(row) : null;
  });
}

/** The account an email signs in to, with what checking a password needs. */
export async function accountForSignIn(
  db: Database,
  email: string,
): Promise<(StudioAccount & { passwordHash: string; lockedUntil: Date | null }) | null> {
  const [row] = await db
    .select()
    .from(studioUsers)
    .where(and(sameEmail(email), active))
    .limit(1);
  return row
    ? { ...account(row), passwordHash: row.passwordHash, lockedUntil: row.lockedUntil }
    : null;
}

/**
 * Count one try at a password before it is checked, and return the hash to
 * check it against. Null when the account is locked or gone. Every
 * `maxFailures` tries in a row lock the account for `lockMs`; `finishSignIn`
 * and `setPassword` clear the count when the password was right.
 *
 * Counted first because checking takes a while: guesses sent together would
 * otherwise all be let through before the first wrong one was counted.
 */
export async function countPasswordTry(
  db: Database,
  id: string,
  limits: { maxFailures: number; lockMs: number },
): Promise<{ passwordHash: string } | null> {
  const [row] = await db
    .update(studioUsers)
    .set({
      failedSignIns: sql`case when ${studioUsers.failedSignIns} + 1 >= ${limits.maxFailures} then 0 else ${studioUsers.failedSignIns} + 1 end`,
      lockedUntil: sql`case when ${studioUsers.failedSignIns} + 1 >= ${limits.maxFailures} then now() + make_interval(secs => ${limits.lockMs / 1000}) else ${studioUsers.lockedUntil} end`,
    })
    .where(
      and(
        eq(studioUsers.id, id),
        active,
        or(isNull(studioUsers.lockedUntil), lte(studioUsers.lockedUntil, sql`now()`)),
      ),
    )
    .returning({ passwordHash: studioUsers.passwordHash });
  return row ?? null;
}

/**
 * Start the session of someone whose password was right. False, with no
 * session, when the password that was checked is no longer theirs: a reset or
 * a change that landed meanwhile ended every session, and must end this one.
 */
export async function finishSignIn(
  db: Database,
  input: { id: string; passwordHash: string; tokenHash: string; expiresAt: Date },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(studioUsers)
      .set({ failedSignIns: 0, lockedUntil: null })
      .where(
        and(eq(studioUsers.id, input.id), eq(studioUsers.passwordHash, input.passwordHash), active),
      )
      .returning({ id: studioUsers.id });
    if (!row) return false;
    await tx
      .insert(studioSessions)
      .values({ tokenHash: input.tokenHash, userId: row.id, expiresAt: input.expiresAt });
    return true;
  });
}

/* ---- sessions -------------------------------------------------------------- */

export async function createSession(
  db: Database,
  input: { tokenHash: string; userId: string; expiresAt: Date },
): Promise<void> {
  await db.insert(studioSessions).values(input);
}

/** The account behind a session, while the session is unexpired and the account active. */
export async function sessionAccount(
  db: Database,
  tokenHash: string,
): Promise<StudioAccount | null> {
  const [row] = await db
    .select({ user: studioUsers })
    .from(studioSessions)
    .innerJoin(studioUsers, eq(studioUsers.id, studioSessions.userId))
    .where(
      and(
        eq(studioSessions.tokenHash, tokenHash),
        gt(studioSessions.expiresAt, sql`now()`),
        active,
      ),
    )
    .limit(1);
  return row ? account(row.user) : null;
}

export async function deleteSession(db: Database, tokenHash: string): Promise<void> {
  await db.delete(studioSessions).where(eq(studioSessions.tokenHash, tokenHash));
}

/* ---- people ---------------------------------------------------------------- */

/** Everyone who can sign in, the owner first. */
export async function listAccounts(db: Database): Promise<StudioAccount[]> {
  const rows = await db
    .select()
    .from(studioUsers)
    .where(active)
    .orderBy(sql`${studioUsers.owner} desc`, asc(studioUsers.createdAt));
  return rows.map(account);
}

export type AccessChange = { ok: true } | { ok: false; reason: "not-found" | "last-admin" };

async function activeAdmins(tx: Tx): Promise<string[]> {
  const rows = await tx
    .select({ id: studioUsers.id })
    .from(studioUsers)
    .where(and(eq(studioUsers.role, "admin"), active));
  return rows.map((row) => row.id);
}

/** Change what someone may do. The last admin can't be demoted: someone must be able to invite. */
export async function setAccountRole(
  db: Database,
  id: string,
  role: AccountRole,
): Promise<AccessChange> {
  return db.transaction(async (tx) => {
    await lockAccounts(tx);
    const [row] = await tx
      .select({ role: studioUsers.role })
      .from(studioUsers)
      .where(and(eq(studioUsers.id, id), active));
    if (!row) return { ok: false, reason: "not-found" } as const;
    if (row.role === "admin" && role !== "admin") {
      const admins = await activeAdmins(tx);
      if (admins.length <= 1) return { ok: false, reason: "last-admin" } as const;
    }
    await tx
      .update(studioUsers)
      .set({ role, updatedAt: sql`now()` })
      .where(eq(studioUsers.id, id));
    return { ok: true } as const;
  });
}

/**
 * Take someone's access away: the account is disabled, never deleted, so what
 * they did stays attributed, and their sessions end now.
 */
export async function disableAccount(db: Database, id: string): Promise<AccessChange> {
  return db.transaction(async (tx) => {
    await lockAccounts(tx);
    const [row] = await tx
      .select({ role: studioUsers.role, email: studioUsers.email })
      .from(studioUsers)
      .where(and(eq(studioUsers.id, id), active));
    if (!row) return { ok: false, reason: "not-found" } as const;
    if (row.role === "admin" && (await activeAdmins(tx)).length <= 1) {
      return { ok: false, reason: "last-admin" } as const;
    }
    await tx
      .update(studioUsers)
      .set({ disabledAt: sql`now()`, owner: false, updatedAt: sql`now()` })
      .where(eq(studioUsers.id, id));
    await tx.delete(studioSessions).where(eq(studioSessions.userId, id));
    await tx
      .update(studioInvites)
      .set({ revokedAt: sql`now()` })
      .where(and(sql`lower(${studioInvites.email}) = lower(${row.email})`, open));
    return { ok: true } as const;
  });
}

/**
 * Replace a password and end every other session the account has. False, with
 * nothing changed, when `currentHash` is no longer the account's password: a
 * reset that landed while the person was typing wins.
 */
export async function setPassword(
  db: Database,
  input: { id: string; currentHash: string; passwordHash: string; keepSession?: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(studioUsers)
      .set({
        passwordHash: input.passwordHash,
        failedSignIns: 0,
        lockedUntil: null,
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(studioUsers.id, input.id), eq(studioUsers.passwordHash, input.currentHash), active),
      )
      .returning({ id: studioUsers.id });
    if (!row) return false;
    await tx
      .delete(studioSessions)
      .where(
        and(
          eq(studioSessions.userId, input.id),
          input.keepSession ? sql`${studioSessions.tokenHash} <> ${input.keepSession}` : undefined,
        ),
      );
    return true;
  });
}

/* ---- invitations ----------------------------------------------------------- */

const open = and(
  isNull(studioInvites.acceptedAt),
  isNull(studioInvites.revokedAt),
  gt(studioInvites.expiresAt, sql`now()`),
);

/** Invitations nobody has used yet, newest first. */
export async function openInvites(db: Database): Promise<StudioInvite[]> {
  const rows = await db
    .select()
    .from(studioInvites)
    .where(open)
    .orderBy(sql`${studioInvites.createdAt} desc`);
  return rows.map(invite);
}

/**
 * Invite someone. Refused when they can already sign in; an earlier open
 * invitation to the same address is replaced, so only the newest link works.
 */
export async function createInvite(
  db: Database,
  input: {
    email: string;
    name?: string;
    role: AccountRole;
    tokenHash: string;
    invitedById: string | null;
    expiresAt: Date;
  },
): Promise<{ ok: true; invite: StudioInvite } | { ok: false; reason: "has-account" }> {
  return db.transaction(async (tx) => {
    await lockAccounts(tx);
    const [existing] = await tx
      .select({ id: studioUsers.id })
      .from(studioUsers)
      .where(and(sameEmail(input.email), active));
    if (existing) return { ok: false, reason: "has-account" } as const;
    return { ok: true, invite: await replaceInvite(tx, input) } as const;
  });
}

/**
 * A link that sets a new password for someone who has forgotten theirs. It is
 * an invitation to their own account: using it keeps their role and signs
 * out every browser they were signed in on.
 */
export async function createPasswordReset(
  db: Database,
  input: { accountId: string; tokenHash: string; invitedById: string | null; expiresAt: Date },
): Promise<{ ok: true; invite: StudioInvite } | { ok: false; reason: "not-found" }> {
  return db.transaction(async (tx) => {
    await lockAccounts(tx);
    const [row] = await tx
      .select()
      .from(studioUsers)
      .where(and(eq(studioUsers.id, input.accountId), active));
    if (!row) return { ok: false, reason: "not-found" } as const;
    const invite = await replaceInvite(tx, {
      email: row.email,
      ...(row.name ? { name: row.name } : {}),
      role: row.role as AccountRole,
      tokenHash: input.tokenHash,
      invitedById: input.invitedById,
      expiresAt: input.expiresAt,
    });
    return { ok: true, invite } as const;
  });
}

async function replaceInvite(
  tx: Tx,
  input: {
    email: string;
    name?: string;
    role: AccountRole;
    tokenHash: string;
    invitedById: string | null;
    expiresAt: Date;
  },
): Promise<StudioInvite> {
  await tx
    .update(studioInvites)
    .set({ revokedAt: sql`now()` })
    .where(and(sql`lower(${studioInvites.email}) = lower(${input.email})`, open));
  const [row] = await tx
    .insert(studioInvites)
    .values({
      email: input.email,
      name: input.name ?? null,
      role: input.role,
      tokenHash: input.tokenHash,
      invitedById: input.invitedById,
      expiresAt: input.expiresAt,
    })
    .returning();
  if (!row) throw new Error("insert returned no row");
  return invite(row);
}

/** Whether an email already belongs to someone who can sign in: a link for it is a reset. */
export async function hasActiveAccount(db: Database, email: string): Promise<boolean> {
  const [row] = await db
    .select({ id: studioUsers.id })
    .from(studioUsers)
    .where(and(sameEmail(email), active))
    .limit(1);
  return Boolean(row);
}

/** Whether any of these emails belongs to someone whose access was taken away. */
export async function hasDisabledAccount(
  db: Database,
  emails: readonly string[],
): Promise<boolean> {
  if (emails.length === 0) return false;
  const lowered = emails.map((email) => email.toLowerCase());
  const [row] = await db
    .select({ id: studioUsers.id })
    .from(studioUsers)
    .where(
      and(inArray(sql`lower(${studioUsers.email})`, lowered), isNotNull(studioUsers.disabledAt)),
    )
    .limit(1);
  return Boolean(row);
}

/** The open invitation a link's token names, or null when it is used, revoked or expired. */
export async function readInvite(db: Database, tokenHash: string): Promise<StudioInvite | null> {
  const [row] = await db
    .select()
    .from(studioInvites)
    .where(and(eq(studioInvites.tokenHash, tokenHash), open))
    .limit(1);
  return row ? invite(row) : null;
}

export async function revokeInvite(db: Database, id: string): Promise<boolean> {
  const rows = await db
    .update(studioInvites)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(studioInvites.id, id), open))
    .returning({ id: studioInvites.id });
  return rows.length > 0;
}

/**
 * Use an invitation. One use: it is locked and marked accepted in the same
 * transaction. For a new address it creates the account. For someone who can
 * already sign in it is a password reset: the role stays, and every other
 * session ends. Someone whose access was taken away and who is invited again
 * gets their old account back, so their history stays theirs.
 */
export async function acceptInvite(
  db: Database,
  input: { tokenHash: string; name?: string; passwordHash: string },
): Promise<InviteUse> {
  return useInvite(db, eq(studioInvites.tokenHash, input.tokenHash), input);
}

/**
 * Use the newest open invitation for an email, for someone who proved they
 * own the address another way: a verified email from single sign-on. Only for
 * an address that can't sign in yet. For someone who can, an invitation is a
 * password reset, and that still takes its link.
 */
export async function acceptInviteForEmail(
  db: Database,
  input: { email: string; name?: string; passwordHash: string },
): Promise<InviteUse> {
  const forEmail = sql`lower(${studioInvites.email}) = lower(${input.email})`;
  return useInvite(db, forEmail, input, { newAccountsOnly: true });
}

type InviteUse = { ok: true; account: StudioAccount } | { ok: false; reason: "invalid" };

async function useInvite(
  db: Database,
  which: SQL | undefined,
  input: { name?: string; passwordHash: string },
  { newAccountsOnly = false } = {},
): Promise<InviteUse> {
  return db.transaction(async (tx) => {
    await lockAccounts(tx);
    const [row] = await tx
      .select()
      .from(studioInvites)
      .where(and(which, open))
      .orderBy(sql`${studioInvites.createdAt} desc`)
      .limit(1)
      .for("update");
    if (!row) return { ok: false, reason: "invalid" } as const;
    const [current] = await tx.select().from(studioUsers).where(sameEmail(row.email)).limit(1);
    const name = input.name?.trim() || current?.name || row.name;
    // A link made before the account was disabled never brings it back.
    if (current?.disabledAt && current.disabledAt > row.createdAt) {
      return { ok: false, reason: "invalid" } as const;
    }
    const reset = Boolean(current && !current.disabledAt);
    if (reset && newAccountsOnly) return { ok: false, reason: "invalid" } as const;
    const [saved] = current
      ? await tx
          .update(studioUsers)
          .set({
            name,
            ...(reset ? {} : { role: row.role }),
            passwordHash: input.passwordHash,
            disabledAt: null,
            failedSignIns: 0,
            lockedUntil: null,
            updatedAt: sql`now()`,
          })
          .where(eq(studioUsers.id, current.id))
          .returning()
      : await tx
          .insert(studioUsers)
          .values({ email: row.email, name, role: row.role, passwordHash: input.passwordHash })
          .returning();
    if (current) await tx.delete(studioSessions).where(eq(studioSessions.userId, current.id));
    await tx
      .update(studioInvites)
      .set({ acceptedAt: sql`now()` })
      .where(eq(studioInvites.id, row.id));
    if (!saved) throw new Error("account write returned no row");
    return { ok: true, account: account(saved) } as const;
  });
}
