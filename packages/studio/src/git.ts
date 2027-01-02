/**
 * The git surface behind the Changes drawer.
 *
 * Graft has no draft table, no publish flag and no undo stack, because content
 * is git-authoritative. So the honest answer to "what have I changed?" is
 * `git status`, and the honest answer to "make it permanent" is a commit. This
 * module is those two questions, scoped to the content directory and answered
 * in a shape the UI can render without knowing any git.
 *
 * Scoped to contentDir on purpose — the same line `revert.ts` draws. The
 * operator asked about their content, not their source; a Studio offering to
 * commit `src/` would be a git client, which is not what this is.
 *
 * Nothing here pushes, and nothing here rewrites history. A local commit needs
 * no credentials, reaches nobody, and is reversible; pushing is a remote write,
 * which is a deliberate separate feature (the GitHub App). The parity rule the
 * Studio lives under is satisfied without a new command: the headless
 * equivalent of this surface is git itself.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, existsSync, openSync, readFileSync, readSync, rmSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { gitBlobSha, inTurn, resolveContained } from "@usegraft/core/compiler";
import { GraftError } from "@usegraft/core/contracts";
import type {
  ChangeStatus,
  ChangedFileDto,
  CommitResultDto,
  DiffHunkDto,
  DiffLineDto,
  FileDiffDto,
  GitChangesDto,
} from "./types";

const exec = promisify(execFile);

/**
 * Every Git call reads its paths literally. Without this, a path such as
 * `:(top)file` is pathspec syntax that reaches outside the content folder.
 */
const gitEnv = () => ({ ...process.env, GIT_LITERAL_PATHSPECS: "1" });

/** Trimmed stdout — for scalar answers (a sha, a branch name). */
export async function git(
  cwd: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<string> {
  const { stdout } = await exec("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...gitEnv(), ...env },
  });
  return stdout.trim();
}

/** Run git with `input` on stdin, and extra environment, returning trimmed stdout. */
async function gitWithInput(
  cwd: string,
  args: string[],
  input: Buffer,
  env: Record<string, string> = {},
): Promise<string> {
  const child = execFile("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...gitEnv(), ...env },
  });
  child.stdin?.end(input);
  const { stdout } = await new Promise<{ stdout: string }>((done, fail) => {
    let out = "";
    let err = "";
    child.stdout?.on("data", (chunk: string) => (out += chunk));
    child.stderr?.on("data", (chunk: string) => (err += chunk));
    child.on("error", fail);
    child.on("close", (code) => {
      if (code === 0) done({ stdout: out });
      else
        fail(
          Object.assign(new Error(err || `git exited with ${code}`), {
            stderr: err,
          }),
        );
    });
  });
  return stdout.trim();
}

/**
 * Untouched stdout — for machine formats where whitespace is data.
 *
 * Not a stylistic split: trimming `--porcelain` output is exactly the bug
 * `parsePorcelainPaths` had to be rewritten around, because the status field's
 * leading space is significant and a trim eats it.
 *
 * `maxBuffer` is raised because a first-commit diff of a whole content tree
 * comfortably exceeds Node's 1 MB default, and the failure mode there is a
 * truncated diff rather than an error.
 */
export async function gitRaw(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec("git", args, {
    cwd,
    encoding: "utf8",
    env: gitEnv(),
    maxBuffer: 32 * 1024 * 1024,
  });
  return stdout;
}

/**
 * When each file under the content folder was last committed, in ms, by its
 * path relative to that folder. One `git log` pass for the whole tree; a file
 * that was never committed is absent, and outside a repository the map is
 * empty.
 *
 * A file's mtime is not when it was edited: a clone, a checkout or a copy
 * sets every file's mtime to that moment, so every untouched entry read
 * "Edited just now".
 */
export async function lastCommitTimes(contentDir: string): Promise<Map<string, number>> {
  const out = await gitRaw(contentDir, [
    "log",
    "--relative",
    "--name-only",
    "--format=%x00%ct",
    "--",
    ".",
  ]).catch(() => "");
  const times = new Map<string, number>();
  let at = 0;
  for (const line of out.split("\n")) {
    if (line.startsWith("\0")) {
      at = Number(line.slice(1)) * 1000;
      continue;
    }
    const path = line.trim();
    // Newest first: the first time a path appears is its last commit.
    if (path && !times.has(path)) times.set(path, at);
  }
  return times;
}

/* ---- status -------------------------------------------------------------- */

export interface PorcelainEntry {
  /** Index (staged) column. */
  x: string;
  /** Work-tree column. */
  y: string;
  /** Repository-root-relative, forward slashes — how git emits it. */
  path: string;
  /** Previous path, on a rename or copy. */
  from?: string;
}

/**
 * Parse `git status --porcelain -z`.
 *
 * `-z` rather than the newline format for one reason: it is unambiguous.
 * Newline output quotes and escapes any path with a space or a non-ASCII
 * character, so reading it means re-implementing git's C quoting; `-z` emits
 * the bytes verbatim and separates records with NUL, which no path can contain.
 *
 * Records are `XY<space>PATH<NUL>`; a rename or copy appends its source as the
 * next NUL-terminated field, so that case consumes two records.
 */
export function parsePorcelainZ(out: string): PorcelainEntry[] {
  const fields = out.split("\0");
  const entries: PorcelainEntry[] = [];

  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    // A trailing NUL leaves an empty tail; short records are not records.
    if (!field || field.length < 4) continue;

    const x = field[0] as string;
    const y = field[1] as string;
    // The status field is exactly two columns plus one space. Fixed offset is
    // safe here (unlike the trimmed newline format) because `-z` output is
    // never trimmed by us — the leading columns always survive.
    const path = field.slice(3);
    if (!path) continue;

    const entry: PorcelainEntry = { x, y, path };
    if (x === "R" || x === "C" || y === "R" || y === "C") {
      const from = fields[++i];
      if (from) entry.from = from;
    }
    entries.push(entry);
  }

  return entries;
}

/**
 * git's two status columns, in the editor's vocabulary.
 *
 * The work-tree column wins when it says the file is gone: the drawer
 * describes what the operator has *now*, so a document staged as new and then
 * deleted from disk reads as deleted, not as new.
 */
export function statusOf(entry: Pick<PorcelainEntry, "x" | "y">): ChangeStatus {
  const { x, y } = entry;
  if (x === "?") return "added";
  if (x === "R" || y === "R" || x === "C" || y === "C") return "renamed";
  if (y === "D" || x === "D") return "deleted";
  if (x === "A") return "added";
  return "modified";
}

/** Anything in the index column means part of this change is already staged. */
export const isStaged = (entry: Pick<PorcelainEntry, "x">): boolean =>
  entry.x !== " " && entry.x !== "?";

/**
 * Re-base a repository-root-relative path onto the content directory.
 *
 * `git status` reports from the repository root no matter which directory it
 * ran in — a detail that silently produces paths nothing can open if you
 * assume otherwise. `git rev-parse --show-prefix` is the offset between them.
 *
 * Returns null for paths outside the content directory, which makes the
 * function total: callers filter rather than branch.
 */
export function toContentRelative(path: string, prefix: string): string | null {
  if (!prefix) return path;
  const base = prefix.endsWith("/") ? prefix : `${prefix}/`;
  return path.startsWith(base) ? path.slice(base.length) : null;
}

function toChange(entry: PorcelainEntry, prefix: string): ChangedFileDto | null {
  const path = toContentRelative(entry.path, prefix);
  if (!path) return null;
  const from = entry.from ? toContentRelative(entry.from, prefix) : null;
  return {
    path,
    status: statusOf(entry),
    staged: isStaged(entry),
    ...(from ? { from } : {}),
  };
}

/**
 * The branch header `git status -b` prints as its first record.
 *
 * Three shapes, and only the first is the common one:
 *   `## main...origin/main [ahead 6]`   tracking a remote
 *   `## main`                           no upstream
 *   `## HEAD (no branch)`               detached
 *
 * Returns null for detached, because "HEAD" is not a branch name and showing
 * it as one would misname where a commit lands.
 */
export function parseBranchHeader(record: string): string | null {
  const rest = record.slice(3).trim();
  if (!rest || rest.startsWith("HEAD (")) return null;
  const name = (rest.split("...")[0] ?? "").split(" ")[0] ?? "";
  return name && name !== "HEAD" ? name : null;
}

/** Branch and files out of one `git status -b --porcelain -z` call. */
export function parseStatusZ(out: string): { branch: string | null; entries: PorcelainEntry[] } {
  const records = out.split("\0");
  const first = records[0] ?? "";
  const isHeader = first.startsWith("## ");
  return {
    branch: isHeader ? parseBranchHeader(first) : null,
    // Rejoin so the rename pairing in parsePorcelainZ still sees its two
    // consecutive fields; slicing the array here would have to duplicate it.
    entries: parsePorcelainZ(records.slice(isHeader ? 1 : 0).join("\0")),
  };
}

/**
 * What has changed in the content directory since the last commit.
 *
 * Two git invocations, not four. That matters because this runs on every
 * document save to keep the top bar's count live, and on Windows a process
 * spawn is expensive enough to feel: `rev-parse` answers two questions at
 * once, and `status -b` carries the branch that would otherwise be a third.
 *
 * Never throws for the absence of git. A project that is not a repository is
 * an unusual Graft project but a legitimate one — content still compiles and
 * serves — so this reports `tracked: false` with the reason and lets the
 * drawer explain, exactly as `asset-url` returns a null URL rather than a 500
 * when a static project has no asset store. Errors are for the commit path,
 * where the operator asked for something that genuinely cannot happen.
 */
export async function readChanges(contentDir: string): Promise<GitChangesDto> {
  let prefix: string;
  let head: string | null = null;

  try {
    // Raw, and split before trimming: when the content directory *is* the
    // repository root the prefix is empty, so the first line is empty — and a
    // trim would delete it and shift the SHA into the prefix's place.
    const out = await gitRaw(contentDir, ["rev-parse", "--show-prefix", "--short", "HEAD"]);
    const [prefixLine, headLine] = out.split("\n");
    prefix = (prefixLine ?? "").trim();
    head = (headLine ?? "").trim() || null;
  } catch (error) {
    // A repository with no commits yet fails on `HEAD` but is still a
    // repository — a normal state on a project's first day, and one where
    // every file is new. Retry without the part that needs a commit.
    try {
      prefix = await git(contentDir, ["rev-parse", "--show-prefix"]);
    } catch (fatal) {
      return {
        tracked: false,
        reason: reasonForMissingGit(fatal ?? error),
        gitBranch: null,
        head: null,
        files: [],
      };
    }
  }

  // `-uall` lists the files inside a new directory rather than collapsing it
  // to `dir/`: a new section of docs must arrive as documents, not as a folder
  // the operator cannot review or select.
  const raw = await gitRaw(contentDir, ["status", "--porcelain", "-z", "-b", "-uall", "--", "."]);
  const { branch, entries } = parseStatusZ(raw);

  const files = entries
    .map((entry) => toChange(entry, prefix))
    .filter((change): change is ChangedFileDto => change !== null)
    .sort((a, b) => a.path.localeCompare(b.path));

  return { tracked: true, gitBranch: branch, head, files };
}

function reasonForMissingGit(error: unknown): string {
  const code = (error as { code?: string })?.code;
  if (code === "ENOENT") {
    return "git is not installed, or not on this process's PATH.";
  }
  return "This content directory is not inside a git repository.";
}

/* ---- diff ---------------------------------------------------------------- */

/** Hard cap on rendered diff lines. A 4,000-line paste is not review material. */
const MAX_DIFF_LINES = 600;

/**
 * Parse a unified diff into hunks with per-line numbering.
 *
 * Parsed on the server so the UI stays a renderer and this stays testable —
 * the same reason the content tree is merged server-side rather than joined in
 * the browser.
 *
 * `\ No newline at end of file` is dropped: it is a note about the previous
 * line, not a line, and the drawer is for review rather than for reconstructing
 * a patch.
 */
export function parseUnifiedDiff(text: string): { hunks: DiffHunkDto[]; truncated: boolean } {
  const hunks: DiffHunkDto[] = [];
  let current: DiffHunkDto | null = null;
  let oldLine = 0;
  let newLine = 0;
  let rendered = 0;
  let truncated = false;

  for (const line of text.split("\n")) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
    if (header) {
      oldLine = Number(header[1]);
      newLine = Number(header[3]);
      current = {
        heading: (header[5] ?? "").trim(),
        oldStart: oldLine,
        oldLines: header[2] === undefined ? 1 : Number(header[2]),
        newStart: newLine,
        newLines: header[4] === undefined ? 1 : Number(header[4]),
        lines: [],
      };
      hunks.push(current);
      continue;
    }

    if (!current) continue; // preamble: diff --git, index, ---, +++
    if (line.startsWith("\\")) continue;

    if (rendered >= MAX_DIFF_LINES) {
      truncated = true;
      break;
    }

    const marker = line[0];
    const text_ = line.slice(1);
    if (marker === "+") {
      current.lines.push({ kind: "add", text: text_, newLine: newLine++ });
    } else if (marker === "-") {
      current.lines.push({ kind: "remove", text: text_, oldLine: oldLine++ });
    } else if (marker === " ") {
      current.lines.push({ kind: "context", text: text_, oldLine: oldLine++, newLine: newLine++ });
    } else {
      continue; // a stray line between hunks; not ours to interpret
    }
    rendered++;
  }

  // A hunk header with no body survives the truncation break; drop it so the
  // UI never renders an empty frame.
  return { hunks: hunks.filter((hunk) => hunk.lines.length > 0), truncated };
}

/** A file git has never seen has no "before" to diff against — synthesise one. */
function addedFileDiff(fullPath: string): { hunks: DiffHunkDto[]; truncated: boolean } {
  const text = readFileSync(fullPath, "utf8");
  // Split on the terminator, CR included. A `\r` is part of how the line ends,
  // not part of the line — and git normalises it away on commit anyway, so
  // rendering it here would show a byte the diff of that same file will not
  // show once it is tracked.
  const all = text.split(/\r?\n/);
  // A trailing newline splits into a final empty element that is not a line.
  const source = all.at(-1) === "" ? all.slice(0, -1) : all;
  const shown = source.slice(0, MAX_DIFF_LINES);
  const lines: DiffLineDto[] = shown.map((value, i) => ({
    kind: "add",
    text: value,
    newLine: i + 1,
  }));

  return {
    hunks:
      lines.length > 0
        ? [
            {
              heading: "",
              oldStart: 0,
              oldLines: 0,
              newStart: 1,
              newLines: source.length,
              lines,
            },
          ]
        : [],
    truncated: source.length > shown.length,
  };
}

const SNIFF_BYTES = 8000;

/** Cheap binary sniff: a NUL byte in the first block, which is git's own test. */
function looksBinary(fullPath: string): boolean {
  if (statSync(fullPath).size === 0) return false;
  // Reads only the first block. This used to readFileSync the WHOLE file to
  // inspect 8KB of it, so one large file in the content tree made every diff
  // render allocate all of it.
  const buffer = Buffer.alloc(SNIFF_BYTES);
  const fd = openSync(fullPath, "r");
  try {
    const read = readSync(fd, buffer, 0, SNIFF_BYTES, 0);
    return buffer.subarray(0, read).includes(0);
  } finally {
    closeSync(fd);
  }
}

/**
 * The diff for one changed file, against the last commit.
 *
 * `git diff HEAD` rather than staged/unstaged as separate views: "what have I
 * changed since the last commit" is the only question the drawer asks, and
 * splitting it would surface git's index as a concept the editor never opted
 * into. Partial staging still commits correctly — see `commitChanges`.
 */
export async function readFileDiff(contentDir: string, path: string): Promise<FileDiffDto> {
  const fullPath = safeContentPath(contentDir, path);
  const exists = existsSync(fullPath);

  if (exists && looksBinary(fullPath)) {
    return { path, binary: true, hunks: [], added: 0, removed: 0, truncated: false };
  }

  // Tolerant: `git diff HEAD` fails in a repository with no commits, which is
  // precisely when every file is new.
  const raw = await gitRaw(contentDir, ["diff", "HEAD", "--", path]).catch(() => "");

  const parsed =
    raw.trim().length > 0
      ? parseUnifiedDiff(raw)
      : exists
        ? addedFileDiff(fullPath)
        : { hunks: [], truncated: false };

  let added = 0;
  let removed = 0;
  for (const hunk of parsed.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add") added++;
      else if (line.kind === "remove") removed++;
    }
  }

  return { path, binary: false, hunks: parsed.hunks, added, removed, truncated: parsed.truncated };
}

/* ---- commit -------------------------------------------------------------- */

/**
 * Resolve a request-supplied path inside the content directory, or refuse.
 *
 * These arrive over HTTP. The Studio is local by default but hostable, so a
 * path is untrusted input wherever it comes from: resolve it and require the
 * result to still live under the root, which covers `..`, absolute paths and
 * Windows separators in one check rather than three greps.
 */
export function safeContentPath(contentDir: string, path: string): string {
  if (path.startsWith(":")) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: `"${path}" is not a content path: it starts with ":".`,
      fix: "Use a path relative to the content folder, such as docs/getting-started.mdx.",
      details: { path },
    });
  }
  // Was lexical only (resolve + prefix check), which a symlink INSIDE the tree
  // defeats: the string stays contained and readFileSync then follows the link
  // out. Git can commit symlinks, so a cloned template could point a .mdx entry
  // at ~/.ssh/id_rsa and read it back through the diff endpoint.
  return resolveContained(contentDir, path, { label: "content path" });
}

export interface CommitOptions {
  paths: string[];
  message: string;
  /**
   * The person the change is theirs: recorded as the commit's author, while
   * the committer stays the identity git is configured with, the server.
   * Omitted on a Studio nobody signs in to, where that identity is the person.
   */
  author?: { name: string; email?: string };
  /**
   * The version of each path the person reviewed, as the git blob SHA of its
   * bytes, or null for a file that should be gone. A path whose bytes differ
   * at commit time is refused with CONTENT_CONFLICT. The bytes that were
   * compared are the bytes committed, so a save that lands afterwards stays
   * an uncommitted change.
   */
  expected?: Record<string, string | null>;
}

/** `Name <email>` for --author, with nothing in it that could end the field. */
function authorArg(author: { name: string; email?: string }): string {
  const clean = (text: string) => text.replace(/[<>\n\r]/g, "").trim();
  return `${clean(author.name) || "Studio"} <${clean(author.email ?? "")}>`;
}

/**
 * Commit the selected content files.
 *
 * Three deliberate properties:
 *
 * 1. **Only what the drawer showed.** Requested paths are intersected with the
 *    live change set, so this endpoint cannot commit a file the operator was
 *    never shown — a stronger guarantee than path confinement alone, and it
 *    also catches the stale-tab case where the tree moved underneath.
 * 2. **Identity is checked before anything is staged.** `git commit` failing on
 *    an unset `user.email` after a successful `git add` would leave the index
 *    mutated by a request that reported failure. Preflight keeps the failure
 *    total.
 * 3. **Exactly the bytes that were read.** Each selected file is read once,
 *    compared with `expected`, written as a blob, and committed through a
 *    temporary index that holds HEAD plus those blobs. Nothing else the
 *    operator staged, source changes included, is swept in, and a save that
 *    lands after the read stays an uncommitted change. The real index is
 *    brought in line for the committed paths afterwards.
 * 4. **On top of the commit it was built from.** The temporary index is the
 *    whole tree at HEAD, so committed on top of a newer HEAD it would undo
 *    that newer commit. Commits from this process take turns, and one that
 *    another program (a terminal, an editor) slipped a commit under is taken
 *    back and made again.
 */
export async function commitChanges(
  contentDir: string,
  options: CommitOptions,
): Promise<CommitResultDto> {
  const repository = await git(contentDir, ["rev-parse", "--absolute-git-dir"]).catch(
    () => contentDir, // not a repository: refused below, with the reason
  );
  return inTurn(`commit:${repository}`, () => commitNow(contentDir, options));
}

/** How often to build the commit again when HEAD keeps moving under it. */
const COMMIT_ATTEMPTS = 3;

async function commitNow(contentDir: string, options: CommitOptions): Promise<CommitResultDto> {
  const message = options.message.trim();
  if (!message) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: "A commit needs a message.",
      fix: "Describe the change in a sentence. It is what the history will show.",
    });
  }
  if (options.paths.length === 0) {
    throw new GraftError({
      code: "INPUT_VALIDATION_FAILED",
      message: "No files selected.",
      fix: "Select at least one changed file to commit.",
    });
  }

  const changes = await readChanges(contentDir);
  if (!changes.tracked) {
    throw new GraftError({
      code: "GIT_UNAVAILABLE",
      message: changes.reason ?? "Content is not under git.",
      fix: "Run `git init` at the project root and commit once, then the Studio can record changes for you.",
    });
  }

  const known = new Map(changes.files.map((file) => [file.path, file]));
  const selected: ChangedFileDto[] = [];
  for (const path of options.paths) {
    safeContentPath(contentDir, path); // refuses anything outside content
    const file = known.get(path);
    if (!file) {
      throw new GraftError({
        code: "INPUT_VALIDATION_FAILED",
        message: `"${path}" is not in the current change set.`,
        fix: "Reopen Changes to reload the list. The file may already be committed, or reverted.",
        details: { path },
      });
    }
    selected.push(file);
  }

  await requireCommitterIdentity(contentDir);

  // A rename is two paths to git: the new one is written, the old one removed.
  const written = [...new Set(selected.map((file) => file.path))];
  const removed = [...new Set(selected.flatMap((file) => (file.from ? [file.from] : [])))];
  const pathspecs = [...new Set([...written, ...removed])];

  // Read each file once. These bytes are what is compared and what is committed.
  const blobs = new Map<string, Buffer>();
  const executable = new Set<string>();
  const stale: string[] = [];
  for (const path of written) {
    const full = safeContentPath(contentDir, path);
    let bytes: Buffer | null = null;
    try {
      const info = statSync(full);
      if (info.isFile()) {
        bytes = readFileSync(full);
        if (info.mode & 0o111) executable.add(path);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (bytes) blobs.set(path, bytes);
    const { expected } = options;
    if (expected && Object.hasOwn(expected, path)) {
      if ((bytes ? gitBlobSha(bytes) : null) !== (expected[path] ?? null)) stale.push(path);
    }
  }
  if (stale.length > 0) {
    throw new GraftError({
      code: "CONTENT_CONFLICT",
      message: `${stale.map((p) => `"${p}"`).join(", ")} changed while publishing. Nothing was published.`,
      fix: "Review the latest version of those documents, then publish again.",
      details: { stale },
    });
  }

  const commitOnce = async (): Promise<boolean> => {
    let indexFile: string | null = null;
    try {
      const prefix = await git(contentDir, ["rev-parse", "--show-prefix"]);
      const rootPath = (path: string) => `${prefix}${path}`;
      indexFile = resolve(
        contentDir,
        // One file per commit, so two publishes at once never share an index.
        await git(contentDir, ["rev-parse", "--git-path", `index.graft-commit-${randomUUID()}`]),
      );
      const env = { GIT_INDEX_FILE: indexFile };
      const inTempIndex = (args: string[]) => git(contentDir, args, env);

      // No HEAD yet means an empty tree, which an absent index file already is.
      const base = await git(contentDir, ["rev-parse", "--verify", "-q", "HEAD"]).catch(() => "");
      if (base) await inTempIndex(["read-tree", base]);

      for (const path of written) {
        const bytes = blobs.get(path);
        if (!bytes) {
          await inTempIndex(["update-index", "--force-remove", "--", path]);
          continue;
        }
        // `--path` lets clean filters and attributes apply as `git add` applies them.
        const sha = await gitWithInput(
          contentDir,
          ["hash-object", "-w", `--path=${path}`, "--stdin"],
          bytes,
        );
        const mode = executable.has(path) ? "100755" : "100644";
        await inTempIndex([
          "update-index",
          "--add",
          "--cacheinfo",
          `${mode},${sha},${rootPath(path)}`,
        ]);
      }
      for (const path of removed) {
        await inTempIndex(["update-index", "--force-remove", "--", path]);
      }

      // No pathspec: the commit is the temporary index, and commit hooks still run.
      const said = await git(
        contentDir,
        [
          "commit",
          "-m",
          message,
          ...(options.author ? [`--author=${authorArg(options.author)}`] : []),
        ],
        env,
      );
      return await landedOn(contentDir, base, said);
    } catch (error) {
      if (error instanceof GraftError) throw error;
      throw new GraftError({
        code: "COMMIT_FAILED",
        message: "git refused the commit.",
        fix: "Nothing was committed. Check `git status`, resolve what git reported, and commit again from the Studio or a terminal.",
        details: { stderr: stderrOf(error), files: pathspecs },
      });
    } finally {
      if (indexFile) rmSync(indexFile, { force: true });
    }
  };

  let landed = false;
  for (let attempt = 0; attempt < COMMIT_ATTEMPTS && !landed; attempt += 1) {
    landed = await commitOnce();
  }
  if (!landed) {
    throw new GraftError({
      code: "COMMIT_FAILED",
      message: "Something else kept committing to this repository at the same moment.",
      fix: "Nothing was committed. Wait for the other program to finish, then commit again.",
      details: { files: pathspecs },
    });
  }

  // The commit bypassed the real index. Bring it in line for what was
  // committed; the working tree is untouched, so a later edit reads as an
  // ordinary uncommitted change.
  await git(contentDir, ["reset", "-q", "--", ...pathspecs]).catch(() => "");

  const sha = await git(contentDir, ["rev-parse", "HEAD"]).catch(() => "");

  return {
    sha: sha || null,
    shortSha: sha ? sha.slice(0, 7) : "",
    message,
    gitBranch: changes.gitBranch,
    files: selected.map((file) => file.path),
  };
}

/**
 * Whether the commit git just made sits on `base`, the commit its tree was
 * built from ("" for a first commit). git reads HEAD again when it commits, so
 * another program's commit can land in between; the new one would then undo
 * it. In that case take the new commit back and return false.
 *
 * `said` is what `git commit` printed: "[main 1a2b3c4] message". HEAD is not a
 * safe way to find the commit, as yet another one may be on top of it.
 */
async function landedOn(contentDir: string, base: string, said: string): Promise<boolean> {
  const short = /^\[[^\]]* ([0-9a-f]{7,64})\]/m.exec(said)?.[1] ?? "HEAD";
  const made = await git(contentDir, ["rev-parse", short]);
  // The first parent: a commit that finishes a merge has two.
  const parents = await git(contentDir, ["log", "-1", "--format=%P", made]);
  const parent = parents.split(" ")[0] ?? "";
  if (parent === base) return true;
  try {
    // Only if HEAD is still that commit: never over someone else's.
    await git(contentDir, [
      "update-ref",
      "-m",
      "graft: commit again on the newer HEAD",
      "HEAD",
      parent,
      made,
    ]);
  } catch (error) {
    throw new GraftError({
      code: "COMMIT_FAILED",
      message: `Two other commits landed around ${made.slice(0, 7)}, which was built before the first of them and may undo part of it.`,
      fix: `Look at \`git show ${made.slice(0, 7)}\` and run \`git revert ${made.slice(0, 7)}\` if it undoes a change you want, then commit from Studio again.`,
      details: { commit: made, parent, builtOn: base, stderr: stderrOf(error) },
    });
  }
  return false;
}

/**
 * Refuse early when git has no one to attribute the commit to.
 *
 * git's own error here is six lines of shell instructions aimed at a terminal,
 * arriving after the files are staged. Catching it first means the failure
 * changes nothing and the fix names the two commands.
 */
async function requireCommitterIdentity(contentDir: string): Promise<void> {
  // One call for both keys: --get-regexp lists every match, and asking twice
  // is a second process spawn for an answer git already gave.
  const config = await git(contentDir, ["config", "--get-regexp", "^user\\.(name|email)$"]).catch(
    () => "",
  );
  const name = /^user\.name\s+\S/m.test(config);
  const email = /^user\.email\s+\S/m.test(config);
  if (name && email) return;

  throw new GraftError({
    code: "COMMIT_FAILED",
    message: "git has no committer identity configured, so it cannot sign the commit.",
    fix: 'Run `git config user.name "Your Name"` and `git config user.email "you@example.com"` in this repository (add --global to set it everywhere), then commit again.',
    details: { hasName: name, hasEmail: email },
  });
}

function stderrOf(error: unknown): string {
  const stderr = (error as { stderr?: string })?.stderr;
  if (typeof stderr === "string" && stderr.trim()) return stderr.trim();
  return error instanceof Error ? error.message : String(error);
}
