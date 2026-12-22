/**
 * Authored content on GitHub: every editor drafts on their own branch, and
 * publishing lands one commit on the production branch (or opens a pull
 * request). Nothing touches the local filesystem, so a hosted Studio on a
 * read-only serverless filesystem can save.
 *
 * The model, in git terms:
 *
 *   production  ──●──────●───────●  (main)
 *                  \       \
 *   draft           ●──●────◆──●     (graft-studio/drafts/<editor>)
 *                   saves   merge of main, when it cannot clobber anything
 *
 * - `base` is the merge base of draft and production.
 * - `mine` is what the draft changed since base, minus anything production
 *   already has byte for byte (a published draft, or a squash merge of a
 *   review, shows nothing).
 * - `theirs` is what production changed since base.
 * - A path in both whose bytes differ is a conflict. It is never resolved
 *   silently: the draft is only re-based onto production when no such path
 *   exists, and publish refuses until the editor chooses.
 *
 * Every ref update is a fast-forward, never forced, which makes each one a
 * compare-and-swap: two tabs saving at once cannot drop each other's change,
 * one of them retries on the new head.
 *
 * Git objects are immutable and content-addressed, so everything read by SHA
 * is cached for the life of the instance with no invalidation to get wrong.
 */
import { createHash } from "node:crypto";
import { GraftError } from "@usegraft/contracts";
import { reviewReason, type ReviewRule } from "../../review-rule";
import { gitBlobSha } from "../blob";
import { assertBaseVersion, assertDiscardable } from "../conflict";
import { trimChar } from "../trim";
import type {
  ActivityEntry,
  ContentStore,
  DraftChange,
  DraftWorkflow,
  HistoryEntry,
  PublishMode,
  PublishOptions,
  PublishResult,
  ReviewRequest,
  StoreActor,
  StoredFile,
  StoreInfo,
  WriteOptions,
} from "../types";
import type { GitHubAuth } from "./auth";
import {
  GitHubClient,
  type CommitAuthor,
  type ListedCommit,
  type NewTreeEntry,
  type PullRequest,
} from "./client";

export interface GitHubStoreOptions {
  /** "owner/name". */
  repo: string;
  auth: GitHubAuth;
  /** The production branch. Default "main". */
  branch?: string;
  /**
   * Where the content directory sits in the repository, forward slashes, no
   * leading slash. "" when content is the repository root. Default "content".
   */
  contentPath?: string;
  /** What publishing does for someone allowed to publish. Default "direct". */
  publishMode?: PublishMode;
  /**
   * The commit the running deployment was built from. Lists read the local
   * checkout, so the overlay is computed against this; without it the
   * overlay assumes the checkout matches production.
   */
  deployedSha?: string;
  /** Prefix for the branches the store creates. Default "graft-studio". */
  branchPrefix?: string;
  apiUrl?: string;
  fetch?: typeof fetch;
  /**
   * Publishes that go through a pull request even for someone allowed to
   * publish directly: deletions, some collections, large changes. Off by
   * default here; `graft serve` passes the project's rule, which is on.
   */
  reviewRule?: ReviewRule | false;
}

/** path (content-relative) -> blob SHA */
type Files = ReadonlyMap<string, string>;

interface DraftState {
  main: string;
  draft: string | null;
  base: string;
  mainFiles: Files;
  baseFiles: Files;
  draftFiles: Files;
  /** path -> draft blob (null: deleted) */
  mine: Map<string, string | null>;
  /** path -> production blob (null: deleted) */
  theirs: Map<string, string | null>;
}

const MAX_ATTEMPTS = 3;
const BLOB_CACHE_LIMIT = 2_000;

export class GitHubStore implements ContentStore {
  readonly kind = "github" as const;
  readonly drafts: DraftWorkflow;
  private readonly client: GitHubClient;
  private readonly branch: string;
  private readonly contentPath: string;
  private readonly prefix: string;
  private readonly publishMode: PublishMode;
  private readonly deployedSha: string | undefined;
  private readonly reviewRule: ReviewRule | false;

  private readonly commits = new Map<string, { tree: string; parents: string[] }>();
  private readonly files = new Map<string, Files>();
  private readonly bases = new Map<string, string>();
  private readonly blobs = new Map<string, string>();

  constructor(options: GitHubStoreOptions) {
    this.client = new GitHubClient({
      repo: options.repo,
      auth: options.auth,
      apiUrl: options.apiUrl,
      fetch: options.fetch,
    });
    this.branch = options.branch ?? "main";
    this.contentPath = trimChar(options.contentPath ?? "content", "/", "both");
    this.prefix = options.branchPrefix ?? "graft-studio";
    this.publishMode = options.publishMode ?? "direct";
    this.deployedSha = options.deployedSha;
    this.reviewRule = options.reviewRule ?? false;
    this.drafts = {
      changes: (actor) => this.changes(actor),
      readPublished: (path) => this.readPublished(path),
      publish: (opts) => this.publish(opts),
      discard: (actor, paths, opts) => this.discard(actor, paths, opts?.expected),
      reviews: (actor) => this.reviews(actor),
    };
  }

  info(): StoreInfo {
    return {
      kind: "github",
      repository: this.client.repo,
      branch: this.branch,
      publishMode: this.publishMode,
      url: this.client.webUrl(""),
    };
  }

  /** The permission a GitHub user holds on the repository. */
  permissionOf(login: string): Promise<string> {
    return this.client.permissionOf(login);
  }

  /* ---- ContentStore ---------------------------------------------------- */

  async read(path: string, actor?: StoreActor): Promise<StoredFile | null> {
    const rel = normalisePath(path);
    const state = actor ? await this.state(actor) : await this.publishedState();
    const sha = state.mine.has(rel) ? state.mine.get(rel) : state.mainFiles.get(rel);
    if (!sha) return null;
    return { raw: await this.blob(sha), version: sha };
  }

  async write(
    path: string,
    raw: string | null,
    options: WriteOptions,
  ): Promise<{ version: string | null }> {
    const rel = normalisePath(path);
    const branch = this.draftBranch(options.actor);
    const version = raw === null ? null : gitBlobSha(raw);

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const state = await this.state(options.actor);
      // The version the editor was shown is the one read() returns: their
      // draft for a path they changed, otherwise production.
      const current = state.mine.has(rel)
        ? (state.mine.get(rel) ?? null)
        : (state.mainFiles.get(rel) ?? null);
      assertBaseVersion(rel, options.baseVersion, current);
      if (version === current && state.draft !== null) return { version };

      const change: Entry = { path: rel, raw };
      const message = `Draft: ${raw === null ? "delete" : "update"} ${rel}`;
      const author = authorOf(options.actor);

      if (state.draft === null) {
        if (version === current) return { version };
        const commit = await this.commitOnto(state.main, state.mainFiles, [change], {
          parents: [state.main],
          message,
          author,
        });
        if (await this.client.createRef(branch, commit)) return { version };
        continue; // another tab created it first
      }

      // Re-base onto production in the same commit when nothing can be
      // clobbered: a merge commit whose first parent is the draft head is a
      // fast-forward for the draft branch, so the ref update stays a CAS.
      const rebase = state.base !== state.main && !this.hasConflict(state);
      const commit = rebase
        ? await this.commitOnto(state.main, state.mainFiles, [...entriesFor(state.mine), change], {
            parents: [state.draft, state.main],
            message,
            author,
          })
        : await this.commitOnto(state.draft, state.draftFiles, [change], {
            parents: [state.draft],
            message,
            author,
          });
      if (await this.client.fastForward(branch, commit)) return { version };
    }
    throw busy(rel);
  }

  async overlay(actor?: StoreActor): Promise<Map<string, StoredFile | null>> {
    const state = actor ? await this.state(actor) : await this.publishedState();
    const deployed = this.deployedSha ? await this.contentFiles(this.deployedSha) : state.mainFiles;
    const effective = new Map(state.mainFiles);
    for (const [path, sha] of state.mine) {
      if (sha === null) effective.delete(path);
      else effective.set(path, sha);
    }
    const out = new Map<string, StoredFile | null>();
    for (const path of new Set([...deployed.keys(), ...effective.keys()])) {
      const sha = effective.get(path);
      if (sha === deployed.get(path)) continue;
      out.set(path, sha ? { raw: await this.blob(sha), version: sha } : null);
    }
    return out;
  }

  /* ---- history -------------------------------------------------------- */

  /**
   * The production branch's commits that touched a path, newest first. The
   * version is left out: finding it costs a tree read per commit, and
   * `readVersion` reads it when someone opens one.
   */
  async history(path: string, options: { limit?: number } = {}): Promise<HistoryEntry[]> {
    const commits = await this.client.listCommits(this.branch, {
      path: this.repoPathOf(normalisePath(path)),
      perPage: Math.min(options.limit ?? 30, 100),
    });
    return commits.map(historyOf);
  }

  async readVersion(path: string, id: string): Promise<StoredFile | null> {
    if (!/^[0-9a-f]{40}$/i.test(id)) {
      throw new GraftError({
        code: "DOCUMENT_NOT_FOUND",
        message: `"${path}" has no version ${id}: a version here is a commit SHA.`,
        fix: "Pick a version from the document's history.",
        details: { path, id },
      });
    }
    const sha = (await this.contentFiles(id)).get(normalisePath(path));
    return sha === undefined ? null : { raw: await this.blob(sha), version: sha };
  }

  /** Commits on the production branch under the content path, newest first. */
  async activity(options: { limit?: number } = {}): Promise<ActivityEntry[]> {
    const commits = await this.client.listCommits(this.branch, {
      ...(this.contentPath ? { path: this.contentPath } : {}),
      perPage: Math.min(options.limit ?? 20, 100),
    });
    return commits.map((commit) => {
      const { version: _version, ...entry } = historyOf(commit);
      return entry;
    });
  }

  private repoPathOf(path: string): string {
    return this.contentPath ? `${this.contentPath}/${path}` : path;
  }

  /**
   * Commit files straight onto the production branch, or through a pull
   * request that is merged at once when GitHub allows it: how a
   * database-sourced project copies what it published into git. Files whose
   * bytes the branch already has are skipped, so a repeat is a no-op.
   */
  async commitFiles(
    files: Array<{ path: string; raw: string | null }>,
    options: {
      message: string;
      author?: StoreActor;
      via?: "commit" | "pull-request";
    },
  ): Promise<{
    commit: { sha: string; url: string } | null;
    review?: ReviewRequest;
    merged: boolean;
  }> {
    const entries = files.map((file) => ({
      path: normalisePath(file.path),
      raw: file.raw,
    }));
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const main = await this.requireMain();
      const mainFiles = await this.contentFiles(main);
      const changes = entries.filter((entry) =>
        entry.raw === null
          ? mainFiles.has(entry.path)
          : mainFiles.get(entry.path) !== gitBlobSha(entry.raw),
      );
      if (changes.length === 0) return { commit: null, merged: true };
      const author = options.author ? authorOf(options.author) : undefined;
      const commit = await this.commitOnto(main, mainFiles, changes, {
        parents: [main],
        message: options.message,
        ...(author ? { author } : {}),
      });
      if (options.via !== "pull-request") {
        if (!(await this.client.fastForward(this.branch, commit))) continue; // production moved
        return {
          commit: { sha: commit, url: this.client.webUrl(`/commit/${commit}`) },
          merged: true,
        };
      }
      // One mirror pull request at a time: while one waits on checks or a
      // review, each run moves it to the latest commit instead of opening
      // another.
      const mirrors = `${this.prefix}/mirror/`;
      const open = (await this.client.listOpenPulls(this.branch)).find((pull) =>
        pull.head.ref.startsWith(mirrors),
      );
      let pull: PullRequest;
      if (open) {
        await this.client.setRef(open.head.ref, commit);
        pull = open;
      } else {
        const head = `${mirrors}${Date.now().toString(36)}`;
        await this.client.createRef(head, commit);
        const title = options.message.split("\n")[0] ?? options.message;
        pull = await this.client.createPull({
          title,
          head,
          base: this.branch,
          body: options.message,
        });
      }
      const merged = await this.client.mergePull(pull.number, commit);
      return {
        commit: { sha: commit, url: this.client.webUrl(`/commit/${commit}`) },
        merged,
        review: {
          id: String(pull.number),
          number: pull.number,
          url: pull.html_url,
          title: pull.title,
          createdAt: pull.created_at,
        },
      };
    }
    throw busy(entries[0]?.path ?? "");
  }

  /** Why the project's review rule sends these paths to a pull request. */
  private async reviewReasons(state: DraftState, paths: string[]): Promise<string[]> {
    if (this.reviewRule === false) return [];
    const reasons: string[] = [];
    for (const path of paths) {
      const beforeSha = state.mainFiles.get(path);
      const afterSha = state.mine.get(path);
      const reason = reviewReason(this.reviewRule, {
        path,
        before: beforeSha ? await this.blob(beforeSha) : null,
        after: afterSha ? await this.blob(afterSha) : null,
      });
      if (reason) reasons.push(reason);
    }
    return reasons;
  }

  /* ---- drafts ---------------------------------------------------------- */

  private async changes(actor: StoreActor): Promise<DraftChange[]> {
    const state = await this.state(actor);
    return [...state.mine]
      .map(([path, sha]): DraftChange => {
        const published = state.mainFiles.get(path) ?? null;
        return {
          path,
          kind: sha === null ? "deleted" : published === null ? "added" : "modified",
          version: sha,
          conflict: isConflict(state, path),
        };
      })
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  private async readPublished(path: string): Promise<StoredFile | null> {
    const rel = normalisePath(path);
    const main = await this.requireMain();
    const sha = (await this.contentFiles(main)).get(rel);
    return sha ? { raw: await this.blob(sha), version: sha } : null;
  }

  private async publish(options: PublishOptions): Promise<PublishResult> {
    let mode = options.mode ?? this.publishMode;
    const resolve = options.resolve ?? {};
    const requested = [...new Set(options.paths.map(normalisePath))];
    if (requested.length === 0) {
      throw new GraftError({
        code: "INPUT_VALIDATION_FAILED",
        message: "Nothing was selected to publish.",
        fix: "Choose at least one changed document.",
      });
    }

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const state = await this.state(options.actor);
      for (const path of requested) {
        if (!state.mine.has(path)) {
          throw new GraftError({
            code: "INPUT_VALIDATION_FAILED",
            message: `"${path}" has no unpublished changes.`,
            fix: "Reload the list of changes: it may already be published or discarded.",
            details: { path },
          });
        }
      }

      // A draft rewritten since the approver looked is refused before
      // anything is committed, on every attempt: a retry re-reads the draft.
      const changed = requested.filter(
        (path) =>
          options.expected !== undefined &&
          Object.hasOwn(options.expected, path) &&
          (options.expected[path] ?? null) !== (state.mine.get(path) ?? null),
      );
      if (changed.length > 0) {
        throw new GraftError({
          code: "CONTENT_CONFLICT",
          message: `${changed.map((p) => `"${p}"`).join(", ")} changed while publishing. Nothing was published.`,
          fix: "Review the latest version of those documents, then publish again.",
          details: { stale: changed },
        });
      }

      const conflicts = requested.filter(
        (path) => isConflict(state, path) && resolve[path] === undefined,
      );
      if (conflicts.length > 0) {
        throw new GraftError({
          code: "CONTENT_CONFLICT",
          message: `${conflicts.length === 1 ? "A document was" : `${conflicts.length} documents were`} also changed on ${this.branch} since this draft began.`,
          fix: 'Publish again with a resolution per document: "mine" publishes the draft over the newer version, "theirs" keeps the published version and discards the draft.',
          details: { conflicts: conflicts.map((path) => ({ path })) },
        });
      }

      const tookTheirs = requested.filter((path) => resolve[path] === "theirs");
      const publishing = requested.filter((path) => resolve[path] !== "theirs");
      const reasons = mode === "direct" ? await this.reviewReasons(state, publishing) : [];
      if (reasons.length > 0) mode = "review";
      const author = authorOf(options.actor);
      const message = options.message?.trim() || defaultMessage(publishing);

      let commit: string | null = null;
      let review: ReviewRequest | undefined;
      if (publishing.length > 0) {
        const entries = publishing.map((path) => ({
          path,
          sha: state.mine.get(path) ?? null,
        }));
        commit = await this.commitOnto(state.main, state.mainFiles, entries, {
          parents: [state.main],
          message,
          author,
        });
        if (mode === "direct") {
          if (!(await this.client.fastForward(this.branch, commit))) continue; // production moved
        } else {
          const reviewBranch = `${this.prefix}/review/${actorKey(options.actor)}-${Date.now().toString(36)}`;
          await this.client.createRef(reviewBranch, commit);
          const pull = await this.client.createPull({
            title: message.split("\n")[0] ?? message,
            head: reviewBranch,
            base: this.branch,
            body: reviewBody(options.actor, publishing, reasons),
          });
          review = {
            id: String(pull.number),
            number: pull.number,
            url: pull.html_url,
            title: pull.title,
            createdAt: pull.created_at,
          };
        }
      }

      await this.settleDraft(options.actor, state, requested);

      return {
        mode,
        commit: commit ? { sha: commit, url: this.client.webUrl(`/commit/${commit}`) } : null,
        published: publishing,
        tookTheirs,
        ...(review ? { review } : {}),
        ...(reasons.length > 0 ? { reviewReasons: reasons } : {}),
      };
    }
    throw busy(requested[0] ?? "");
  }

  private async discard(
    actor: StoreActor,
    paths: string[],
    expected?: Record<string, string | null>,
  ): Promise<void> {
    const requested = [...new Set(paths.map(normalisePath))];
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const state = await this.state(actor);
      assertDiscardable(requested, expected, (path) => state.mine.get(path));
      const dropping = requested.filter((path) => state.mine.has(path));
      if (dropping.length === 0 || state.draft === null) return;
      if (dropping.length === state.mine.size) {
        // Nothing left: clear the draft rather than delete it (see clearDraft).
        if (await this.clearDraft(actor, state.draft)) return;
        continue;
      }
      // Back to the base bytes, so the path stops differing from base. Not to
      // production's: that would be a silent merge of their change.
      const commit = await this.commitOnto(
        state.draft,
        state.draftFiles,
        dropping.map((path) => ({
          path,
          sha: state.baseFiles.get(path) ?? null,
        })),
        {
          parents: [state.draft],
          message: `Draft: discard ${dropping.join(", ")}`,
          author: authorOf(actor),
        },
      );
      if (await this.client.fastForward(this.draftBranch(actor), commit)) return;
    }
    throw busy(requested[0] ?? "");
  }

  private async reviews(actor: StoreActor): Promise<ReviewRequest[]> {
    const mine = `${this.prefix}/review/${actorKey(actor)}-`;
    const pulls = await this.client.listOpenPulls(this.branch);
    return pulls
      .filter((pull) => pull.head.ref.startsWith(mine))
      .map((pull) => ({
        id: String(pull.number),
        number: pull.number,
        url: pull.html_url,
        title: pull.title,
        createdAt: pull.created_at,
      }));
  }

  /**
   * Tidy the draft after a publish: it lets go of every path that was
   * published, submitted, or dropped for production's version, by going back
   * to base bytes. Holding production's own bytes instead would only look
   * settled until production changed again. The path would then come back as
   * a draft nobody wrote, in conflict with the newer version.
   *
   * A save can land first and move the draft. The draft is then read again,
   * and a path that save rewrote is left alone.
   */
  private async settleDraft(actor: StoreActor, before: DraftState, paths: string[]): Promise<void> {
    const settled = new Map(paths.map((path) => [path, before.baseFiles.get(path) ?? null]));
    const wasIn = (files: Files, path: string) => files.get(path) ?? null;

    let state = before;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (attempt > 0) state = await this.state(actor);
      const { draft, draftFiles } = state;
      if (draft === null) return;
      const untouched = [...settled].filter(
        ([path]) => wasIn(draftFiles, path) === wasIn(before.draftFiles, path),
      );
      const settling = new Set(untouched.map(([path]) => path));
      if ([...state.mine.keys()].every((path) => settling.has(path))) {
        if (await this.clearDraft(actor, draft)) return;
        continue;
      }
      const entries: TreeChange[] = untouched
        .filter(([path, sha]) => wasIn(draftFiles, path) !== sha)
        .map(([path, sha]) => ({ path, sha }));
      if (entries.length === 0) return;
      const commit = await this.commitOnto(draft, draftFiles, entries, {
        parents: [draft],
        message: "Draft: settle after publish",
        author: authorOf(actor),
      });
      if (await this.client.fastForward(this.draftBranch(actor), commit)) return;
    }
  }

  /**
   * Empty a draft without deleting its branch. GitHub's REST API has no
   * conditional delete, so "check the head, then delete" loses a save that
   * lands in between. A fast-forward is conditional: the branch moves to a
   * commit holding production's tree, with the old head and production as
   * parents, only if nobody moved it first. The branch then has no changes,
   * and the editor's next save reuses it.
   */
  private async clearDraft(actor: StoreActor, head: string): Promise<boolean> {
    // Production as it is now: a publish has just moved it.
    const main = await this.requireMain();
    const commit = await this.commitOnto(main, await this.contentFiles(main), [], {
      parents: [head, main],
      message: "Draft: clear after publish or discard",
      author: authorOf(actor),
    });
    return this.client.fastForward(this.draftBranch(actor), commit);
  }

  /* ---- state ----------------------------------------------------------- */

  private draftBranch(actor: StoreActor): string {
    return `${this.prefix}/drafts/${actorKey(actor)}`;
  }

  /**
   * The production head. Lookups already in flight are shared, so reading
   * several published files at once (a listing with many pending deletions)
   * costs one ref request, not one each. Nothing is kept once it settles:
   * the next call sees a branch that moved.
   */
  private async requireMain(): Promise<string> {
    this.mainLookup ??= this.lookupMain().finally(() => {
      this.mainLookup = undefined;
    });
    return this.mainLookup;
  }

  private mainLookup: Promise<string> | undefined;

  private async lookupMain(): Promise<string> {
    const main = await this.client.getRef(this.branch);
    if (main === null) {
      throw new GraftError({
        code: "REMOTE_STORE_FAILED",
        message: `${this.client.repo} has no branch "${this.branch}".`,
        fix: "Set GRAFT_GITHUB_BRANCH to the branch your site deploys from.",
        details: { repo: this.client.repo, branch: this.branch },
      });
    }
    return main;
  }

  private async publishedState(): Promise<DraftState> {
    const main = await this.requireMain();
    const mainFiles = await this.contentFiles(main);
    return {
      main,
      draft: null,
      base: main,
      mainFiles,
      baseFiles: mainFiles,
      draftFiles: mainFiles,
      mine: new Map(),
      theirs: new Map(),
    };
  }

  private async state(actor: StoreActor): Promise<DraftState> {
    const [main, draft] = await Promise.all([
      this.requireMain(),
      this.client.getRef(this.draftBranch(actor)),
    ]);
    if (draft === null) return this.publishedState();

    const base = await this.mergeBase(main, draft);
    const [mainFiles, baseFiles, draftFiles] = await Promise.all([
      this.contentFiles(main),
      this.contentFiles(base),
      this.contentFiles(draft),
    ]);

    const theirs = diff(baseFiles, mainFiles);
    const mine = new Map<string, string | null>();
    for (const [path, sha] of diff(baseFiles, draftFiles)) {
      // Already what production holds: published, or merged from review.
      if ((mainFiles.get(path) ?? null) === sha) continue;
      mine.set(path, sha);
    }
    return {
      main,
      draft,
      base,
      mainFiles,
      baseFiles,
      draftFiles,
      mine,
      theirs,
    };
  }

  private hasConflict(state: DraftState): boolean {
    for (const path of state.mine.keys()) if (isConflict(state, path)) return true;
    return false;
  }

  /* ---- git objects ----------------------------------------------------- */

  private async commit(sha: string): Promise<{ tree: string; parents: string[] }> {
    const known = this.commits.get(sha);
    if (known) return known;
    const commit = await this.client.getCommit(sha);
    const value = {
      tree: commit.tree.sha,
      parents: commit.parents.map((p) => p.sha),
    };
    this.commits.set(sha, value);
    return value;
  }

  private async mergeBase(main: string, draft: string): Promise<string> {
    const key = `${main}...${draft}`;
    const known = this.bases.get(key);
    if (known) return known;
    const base = await this.client.mergeBase(main, draft);
    this.bases.set(key, base);
    return base;
  }

  /** Every file under the content path at a commit. */
  private async contentFiles(commitSha: string): Promise<Files> {
    const known = this.files.get(commitSha);
    if (known) return known;

    let tree = (await this.commit(commitSha)).tree;
    const out = new Map<string, string>();
    let found = true;
    for (const segment of this.contentPath ? this.contentPath.split("/") : []) {
      const listing = await this.client.getTree(tree);
      const next = listing.tree.find((entry) => entry.path === segment && entry.type === "tree");
      if (!next) {
        found = false;
        break;
      }
      tree = next.sha;
    }
    if (found) {
      const listing = await this.client.getTree(tree, true);
      if (listing.truncated) {
        throw new GraftError({
          code: "REMOTE_STORE_FAILED",
          message: `The content directory in ${this.client.repo} is too large for GitHub to list in one response.`,
          fix: "Split content across collections in separate directories, or point GRAFT_GITHUB_CONTENT_PATH at the content directory itself rather than the repository root.",
          details: { contentPath: this.contentPath },
        });
      }
      for (const entry of listing.tree) {
        if (entry.type === "blob") out.set(entry.path, entry.sha);
      }
    }
    this.files.set(commitSha, out);
    return out;
  }

  private async blob(sha: string): Promise<string> {
    const known = this.blobs.get(sha);
    if (known !== undefined) return known;
    const raw = await this.client.getBlob(sha);
    if (this.blobs.size >= BLOB_CACHE_LIMIT) {
      const oldest = this.blobs.keys().next().value;
      if (oldest !== undefined) this.blobs.delete(oldest);
    }
    this.blobs.set(sha, raw);
    return raw;
  }

  /**
   * One commit: `parentFiles` plus `changes`, on top of `treeOf`'s tree.
   * Records the resulting file map, computed locally from blob SHAs, so the
   * next read of this commit costs nothing.
   */
  private async commitOnto(
    treeOf: string,
    parentFiles: Files,
    changes: (Entry | TreeChange)[],
    meta: { parents: string[]; message: string; author?: CommitAuthor },
  ): Promise<string> {
    const files = new Map(parentFiles);
    const entries: NewTreeEntry[] = [];
    for (const change of changes) {
      const path = change.path;
      const repoPath = this.contentPath ? `${this.contentPath}/${path}` : path;
      if ("raw" in change) {
        if (change.raw === null) {
          if (!files.has(path)) continue;
          files.delete(path);
          entries.push({
            path: repoPath,
            mode: "100644",
            type: "blob",
            sha: null,
          });
        } else {
          files.set(path, gitBlobSha(change.raw));
          entries.push({
            path: repoPath,
            mode: "100644",
            type: "blob",
            content: change.raw,
          });
        }
      } else if (change.sha === null) {
        if (!files.has(path)) continue;
        files.delete(path);
        entries.push({
          path: repoPath,
          mode: "100644",
          type: "blob",
          sha: null,
        });
      } else {
        files.set(path, change.sha);
        entries.push({
          path: repoPath,
          mode: "100644",
          type: "blob",
          sha: change.sha,
        });
      }
    }
    const baseTree = (await this.commit(treeOf)).tree;
    const tree = entries.length > 0 ? await this.client.createTree(baseTree, entries) : baseTree;
    const sha = await this.client.createCommit({
      message: meta.message,
      tree,
      parents: meta.parents,
      ...(meta.author ? { author: meta.author } : {}),
    });
    this.commits.set(sha, { tree, parents: meta.parents });
    this.files.set(sha, files);
    return sha;
  }
}

interface Entry {
  path: string;
  raw: string | null;
}

interface TreeChange {
  path: string;
  sha: string | null;
}

function entriesFor(mine: Map<string, string | null>): TreeChange[] {
  return [...mine].map(([path, sha]) => ({ path, sha }));
}

function isConflict(state: DraftState, path: string): boolean {
  if (!state.mine.has(path) || !state.theirs.has(path)) return false;
  return (state.theirs.get(path) ?? null) !== (state.mine.get(path) ?? null);
}

/** Paths whose blob differs between two file maps, with the `to` side's blob. */
function diff(from: Files, to: Files): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const [path, sha] of to) if (from.get(path) !== sha) out.set(path, sha);
  for (const path of from.keys()) if (!to.has(path)) out.set(path, null);
  return out;
}

/**
 * A content path from a request: relative, forward slashes, no `..`. The
 * store never touches a filesystem, but a path still names a place in
 * someone's repository, and `../.github/workflows/x.yml` is not content.
 */
function historyOf(commit: ListedCommit): HistoryEntry {
  const by = commit.author?.login ?? commit.commit.author?.name;
  return {
    id: commit.sha,
    at: commit.commit.committer?.date ?? commit.commit.author?.date ?? new Date(0).toISOString(),
    ...(by ? { by } : {}),
    // The first line: the rest of a commit message is detail for git.
    message: commit.commit.message.split("\n")[0] ?? commit.commit.message,
  };
}

export function normalisePath(path: string): string {
  const rel = path.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = rel.split("/");
  if (
    rel === "" ||
    rel.includes("\0") ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${path}" is not a content path.`,
      fix: 'Use a path inside the content directory, like "products/blue-shirt.mdx".',
      details: { path },
    });
  }
  return rel;
}

/**
 * A branch-safe key for an actor: lowercase, `[a-z0-9-]`, bounded, and one
 * key per id. An id that is already a clean key (`ana`, `writer-bot`) is used
 * as is. Any other id (`ana@shop.test`) keeps a readable prefix and gains a
 * hash of the whole id, so `a+b@x.com` and `a-b@x.com` never share a draft.
 *
 * The hash is joined with `--`, which a clean key cannot contain (runs of
 * other characters collapse to one `-`). Without that, a GitHub login such as
 * `ana-lima-shop-test-0123456789` could equal an invite email's hashed key,
 * and two people would share one draft branch.
 */
export function actorKey(actor: StoreActor): string {
  const readable = trimChar(actor.id.toLowerCase().replace(/[^a-z0-9]+/g, "-"), "-", "both");
  if (readable === actor.id && readable.length <= 48) return readable;
  const hash = createHash("sha256").update(actor.id).digest("hex").slice(0, 10);
  const prefix = trimChar(readable.slice(0, 36), "-");
  return prefix ? `${prefix}--${hash}` : `editor--${hash}`;
}

function authorOf(actor: StoreActor): CommitAuthor {
  return {
    name: actor.name?.trim() || actor.id,
    email: actor.email?.trim() || `${actorKey(actor)}@users.noreply.graft.dev`,
  };
}

function defaultMessage(paths: string[]): string {
  const names = paths.map((path) => path.replace(/\.mdx?$/, ""));
  if (names.length === 1) return `Publish ${names[0]}`;
  if (names.length <= 3) return `Publish ${names.join(", ")}`;
  return `Publish ${names.length} documents`;
}

function reviewBody(actor: StoreActor, paths: string[], reasons: string[] = []): string {
  return [
    `Submitted for review from Graft Studio by ${actor.name ?? actor.id}.`,
    ...(reasons.length > 0
      ? [
          "",
          "This site reviews these changes before they go live:",
          ...reasons.map((r) => `- ${r}`),
        ]
      : []),
    "",
    ...paths.map((path) => `- \`${path}\``),
  ].join("\n");
}

function busy(path: string): GraftError {
  return new GraftError({
    code: "CONTENT_CONFLICT",
    message: `"${path}" kept changing while this save was in flight.`,
    fix: "Another tab or editor is saving at the same moment. Retry; nothing was lost.",
    details: { path },
  });
}
